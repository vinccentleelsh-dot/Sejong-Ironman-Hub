import { prisma } from "@/lib/db";
import { ATTENDANCE_STAT_CATEGORIES } from "@/lib/constants";
import { computeDisciplineStats, type DisciplineStats } from "@/lib/discipline-stats";
import { getCompetitionRaces } from "@/lib/competitions";
import { nowKst } from "@/lib/now";
import type { MembershipStatus } from "@/generated/prisma/client";

// 분석 페이지(/analytics)용 집계 모음. 모든 "참석"은 대시보드와 같은 기준 — 정기훈련·공식행사·공식대회의
// 출석 기록만 센다 (대회 참가는 세철포인트에만 반영, ATTENDANCE_STAT_CATEGORIES 참고).
// 아직 안 열린 미래 세션은 항상 제외한다.
//
// today는 nowKst()로 KST 보정된 값이어야 한다 — toISOString().slice(0,10)이 한국 날짜가 된다.

const DAY_MS = 24 * 60 * 60 * 1000;

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

function daysBetween(later: Date, earlier: Date) {
  return Math.floor((later.getTime() - earlier.getTime()) / DAY_MS);
}

async function loadPastStatSessions(today: Date) {
  const list = await prisma.trainingSession.findMany({
    where: { date: { lte: today }, category: { in: ATTENDANCE_STAT_CATEGORIES } },
    select: { id: true, date: true, disciplines: true, attendances: { select: { memberId: true } } },
    orderBy: { date: "asc" },
  });
  // 출석이 입력되지 않은 훈련은 평균을 깎으므로 뺀다
  return list.filter((s) => s.attendances.length > 0);
}

type PastSession = Awaited<ReturnType<typeof loadPastStatSessions>>[number];

// 회원별 참석 날짜 목록 (오름차순)
function attendanceDatesByMember(sessions: PastSession[]) {
  const map = new Map<string, Date[]>();
  for (const s of sessions) {
    for (const a of s.attendances) {
      const list = map.get(a.memberId) ?? [];
      list.push(s.date);
      map.set(a.memberId, list);
    }
  }
  return map;
}

// ─────────────────────────────────────────────────────────────
// ① 참석이 끊긴 회원 — "4주 안 나옴" 한 줄 기준은 활동 회원 대부분이 걸려서 버렸다 (2026.12 결정).
// 꾸준히 나오던 사람이 크게 줄었을 때만, 그것도 보수적으로 잡는다:
//   앞선 6개월에 4번 이상 나왔고 → 최근 6개월은 그 4분의 1 이하 → 12주 넘게 안 나옴.
// 그중 최근 대회에 나갔거나 앞으로 대회를 신청한 사람은 "훈련만 뜸한 회원"으로 따로 둔다.
// 원래 가끔 나오는 사람은 어디에도 넣지 않는다.
// ─────────────────────────────────────────────────────────────

export const LAPSE_MIN_PREV = 4; // 앞선 6개월 최소 참석 횟수
export const LAPSE_DROP_DIVISOR = 4; // 최근 6개월이 앞선 6개월의 1/4 이하
export const LAPSE_MIN_DAYS = 84; // 마지막 참석 후 12주
export const LAPSE_RACE_DAYS = 90; // "최근 대회" 범위

export type ChurnRow = {
  memberId: string;
  name: string;
  status: MembershipStatus;
  lastAttended: string | null;
  daysSince: number | null;
  prevCount: number; // 앞선 6개월(1년 전~6개월 전) 참석 횟수
  recentCount: number; // 최근 6개월 참석 횟수
  yearCount: number; // 최근 1년 참석 횟수
  recentRaces: number; // 최근 90일 출전 대회 수
  upcomingRaces: number; // 앞으로 신청한 대회 수
};

export type ChurnRisk = {
  referenceDate: string | null; // 경과일 계산 기준 = 출석이 기록된 가장 최근 세션 날짜
  lapsed: ChurnRow[]; // 발길이 끊긴 회원 — 대회도 없음
  trainingOnly: ChurnRow[]; // 훈련만 뜸한 회원 — 대회는 나감
  longAbsent: ChurnRow[]; // 최근 1년 참석 0회
  neverAttended: ChurnRow[];
};

export async function getChurnRisk(today: Date = nowKst()): Promise<ChurnRisk> {
  const [members, sessions, races] = await Promise.all([
    prisma.member.findMany({ where: { isActive: true }, select: { id: true, name: true, membershipStatus: true } }),
    loadPastStatSessions(today),
    getCompetitionRaces(),
  ]);
  const datesByMember = attendanceDatesByMember(sessions);

  // 경과일은 "오늘"이 아니라 출석이 마지막으로 기록된 세션 날짜 기준으로 잰다 — 운영진이 출석을
  // 아직 입력 안 한 기간 때문에 전원이 잡히는 걸 막기 위해서.
  const reference = sessions.length > 0 ? sessions[sessions.length - 1].date : null;
  if (!reference) return { referenceDate: null, lapsed: [], trainingOnly: [], longAbsent: [], neverAttended: [] };
  const halfCutoff = new Date(reference.getTime() - 180 * DAY_MS);
  const yearCutoff = new Date(reference.getTime() - 365 * DAY_MS);

  // 대회는 같은 날 같은 대회의 코스 여러 개를 한 번으로 센다
  const todayKey = isoDate(today);
  const raceFromKey = isoDate(new Date(today.getTime() - LAPSE_RACE_DAYS * DAY_MS));
  const recentRaces = new Map<string, Set<string>>();
  const upcomingRaces = new Map<string, Set<string>>();
  for (const r of races) {
    const target = r.startDate > todayKey ? upcomingRaces : r.startDate >= raceFromKey ? recentRaces : null;
    if (!target) continue;
    for (const p of r.participants) {
      if (!p.memberId) continue;
      const set = target.get(p.memberId) ?? new Set<string>();
      set.add(`${r.startDate}|${r.raceName}`);
      target.set(p.memberId, set);
    }
  }

  const rows: ChurnRow[] = members.map((m) => {
    const dates = datesByMember.get(m.id) ?? [];
    const last = dates.length > 0 ? dates[dates.length - 1] : null;
    const recentCount = dates.filter((d) => d > halfCutoff).length;
    const yearCount = dates.filter((d) => d > yearCutoff).length;
    return {
      memberId: m.id,
      name: m.name,
      status: m.membershipStatus,
      lastAttended: last ? isoDate(last) : null,
      daysSince: last ? daysBetween(reference, last) : null,
      prevCount: yearCount - recentCount,
      recentCount,
      yearCount,
      recentRaces: recentRaces.get(m.id)?.size ?? 0,
      upcomingRaces: upcomingRaces.get(m.id)?.size ?? 0,
    };
  });

  const dropped = rows
    .filter(
      (r) =>
        r.daysSince !== null &&
        r.daysSince >= LAPSE_MIN_DAYS &&
        r.prevCount >= LAPSE_MIN_PREV &&
        r.recentCount <= Math.floor(r.prevCount / LAPSE_DROP_DIVISOR)
    )
    .sort((a, b) => (a.daysSince ?? 0) - (b.daysSince ?? 0));
  const racing = (r: ChurnRow) => r.recentRaces + r.upcomingRaces > 0;

  return {
    referenceDate: isoDate(reference),
    lapsed: dropped.filter((r) => !racing(r)),
    trainingOnly: dropped.filter(racing),
    longAbsent: rows
      .filter((r) => r.daysSince !== null && r.yearCount === 0)
      .sort((a, b) => (a.daysSince ?? 0) - (b.daysSince ?? 0)),
    neverAttended: rows.filter((r) => r.daysSince === null).sort((a, b) => a.name.localeCompare(b.name, "ko")),
  };
}

// ─────────────────────────────────────────────────────────────
// ② 신입회원 정착도 — 최근 1년 안에 들어온 사람의 가입 후 첫 90일 참석 횟수.
// "신입회원" 등급이거나, 가입일(없으면 첫 참석일)이 최근 1년 안인 활동 회원이 대상.
// 첫 참석일로 추정할 때, 허브 기록이 시작된 직후(첫 90일) 참석자는 기존 회원일 수 있어 뺀다.
// ─────────────────────────────────────────────────────────────

export type NewcomerRow = {
  memberId: string;
  name: string;
  joined: string;
  joinedFromAttendance: boolean; // 가입일 대신 첫 참석일로 추정했는지
  daysSinceJoin: number;
  first90Count: number;
  totalCount: number;
  lastAttended: string | null;
};

export const NEWCOMER_WINDOW_DAYS = 90;
const NEWCOMER_LOOKBACK_DAYS = 365;

export async function getNewcomerSettlement(today: Date = nowKst()): Promise<NewcomerRow[]> {
  const [members, sessions] = await Promise.all([
    prisma.member.findMany({
      where: { isActive: true },
      select: { id: true, name: true, joinedAt: true, membershipStatus: true },
    }),
    loadPastStatSessions(today),
  ]);
  const datesByMember = attendanceDatesByMember(sessions);
  const todayKey = isoDate(today);
  const addDays = (key: string, days: number) => isoDate(new Date(Date.parse(key) + days * DAY_MS));
  const lookbackKey = addDays(todayKey, -NEWCOMER_LOOKBACK_DAYS);
  const dataStartKey = sessions.length > 0 ? isoDate(sessions[0].date) : todayKey;
  const reliableFromKey = addDays(dataStartKey, NEWCOMER_WINDOW_DAYS);

  const rows: NewcomerRow[] = [];
  for (const m of members) {
    // 날짜만 비교한다 (가입 시각이 붙어 있으면 가입 당일 참석이 빠지던 문제)
    const dates = (datesByMember.get(m.id) ?? []).map(isoDate);
    // 가입일은 회원을 허브에 등록한 날이 들어가 있는 경우가 있어, 그보다 먼저 참석했으면 첫 참석일을 쓴다
    const recorded = m.joinedAt ? isoDate(m.joinedAt) : null;
    const joinedFromAttendance = dates.length > 0 && (!recorded || dates[0] < recorded);
    const joined = joinedFromAttendance ? dates[0] : recorded;
    if (!joined) continue;
    const isNewStatus = m.membershipStatus === "NEW";
    const recent = joined >= lookbackKey && (!joinedFromAttendance || joined >= reliableFromKey);
    if (!isNewStatus && !recent) continue;
    const windowEnd = addDays(joined, NEWCOMER_WINDOW_DAYS);
    rows.push({
      memberId: m.id,
      name: m.name,
      joined,
      joinedFromAttendance,
      daysSinceJoin: Math.max(daysBetween(new Date(todayKey), new Date(joined)), 0),
      first90Count: dates.filter((d) => d >= joined && d < windowEnd).length,
      totalCount: dates.filter((d) => d >= joined).length,
      lastAttended: dates.length > 0 ? dates[dates.length - 1] : null,
    });
  }
  return rows.sort((a, b) => (a.joined < b.joined ? 1 : -1));
}

// ─────────────────────────────────────────────────────────────
// ③ 전년 대비 — 월별 세션수·연인원·회당 평균을 선택 연도와 그 전년도로 나란히.
// 올해 누적 비교는 "작년 같은 날짜까지"로 잘라야 공정하다 (작년은 12월까지 다 있으니까).
// ─────────────────────────────────────────────────────────────

export type PeriodStat = { sessions: number; attendance: number; average: number };
export type YoyMonth = { month: number; cur: PeriodStat | null; prev: PeriodStat | null };
export type YearOverYear = {
  year: number;
  prevYear: number;
  months: YoyMonth[];
  curToDate: PeriodStat;
  prevSamePeriod: PeriodStat;
  cutoffLabel: string; // "10월 29일까지" 같은 비교 기준
};

function periodStat(list: PastSession[]): PeriodStat {
  const attendance = list.reduce((sum, s) => sum + s.attendances.length, 0);
  return { sessions: list.length, attendance, average: list.length > 0 ? attendance / list.length : 0 };
}

export async function getYearOverYear(year: number, today: Date = nowKst()): Promise<YearOverYear> {
  const sessions = await loadPastStatSessions(today);
  const prevYear = year - 1;
  const inYear = (y: number) => sessions.filter((s) => s.date.getUTCFullYear() === y);
  const cur = inYear(year);
  const prev = inYear(prevYear);

  const months: YoyMonth[] = [];
  for (let m = 1; m <= 12; m++) {
    const c = cur.filter((s) => s.date.getUTCMonth() + 1 === m);
    const p = prev.filter((s) => s.date.getUTCMonth() + 1 === m);
    months.push({ month: m, cur: c.length > 0 ? periodStat(c) : null, prev: p.length > 0 ? periodStat(p) : null });
  }

  // 선택 연도가 올해면 오늘 날짜까지, 지난 연도면 12월 31일까지를 같은 기간으로 비교
  const isCurrentYear = year === today.getUTCFullYear();
  const cutMonth = isCurrentYear ? today.getUTCMonth() : 11;
  const cutDay = isCurrentYear ? today.getUTCDate() : 31;
  const prevCutoff = new Date(Date.UTC(prevYear, cutMonth, cutDay, 23, 59, 59));

  return {
    year,
    prevYear,
    months,
    curToDate: periodStat(cur),
    prevSamePeriod: periodStat(prev.filter((s) => s.date <= prevCutoff)),
    cutoffLabel: isCurrentYear ? `${cutMonth + 1}월 ${cutDay}일까지` : "연간 전체",
  };
}

// ─────────────────────────────────────────────────────────────
// ⑥ 월별 종목 분포 — 연도 × 12개월 × 종목. 종목 계산은 대시보드와 같은 computeDisciplineStats.
// ─────────────────────────────────────────────────────────────

export type MonthlyDisciplineRow = { month: number; stats: DisciplineStats };

export async function getMonthlyDisciplineMatrix(year: number, today: Date = nowKst()): Promise<MonthlyDisciplineRow[]> {
  const sessions = (await loadPastStatSessions(today)).filter((s) => s.date.getUTCFullYear() === year);
  const rows: MonthlyDisciplineRow[] = [];
  for (let m = 1; m <= 12; m++) {
    rows.push({ month: m, stats: computeDisciplineStats(sessions.filter((s) => s.date.getUTCMonth() + 1 === m)) });
  }
  return rows;
}

// ─────────────────────────────────────────────────────────────
// ⑤ 대회 전 훈련 준비도 — 이미 열린 대회의 참가자(회원 명단과 매칭된 사람)가 대회 전 8주 동안
// 정기훈련·공식행사·공식대회에 몇 번 나왔는지. 같은 대회의 거리별 부문(풀/하프 등)은 한 대회로 묶는다.
// ─────────────────────────────────────────────────────────────

export const READINESS_WINDOW_DAYS = 56;

export type ReadinessRace = {
  key: string;
  raceName: string;
  date: string;
  dateLabel: string;
  category: string;
  participants: Array<{ memberId: string; name: string; count: number }>;
  unmatchedCount: number; // 회원 명단과 매칭 안 된 참가자 수 (게스트·오탈자)
  average: number;
};

export async function getRaceReadiness(year: number, today: Date = nowKst()): Promise<ReadinessRace[]> {
  const todayStr = isoDate(today);
  const [races, sessions] = await Promise.all([getCompetitionRaces(year), loadPastStatSessions(today)]);
  const datesByMember = attendanceDatesByMember(sessions);

  const grouped = new Map<string, ReadinessRace & { seen: Set<string> }>();
  for (const r of races) {
    if (r.isPending || r.startDate > todayStr) continue;
    const key = `${r.startDate}|${r.raceName}`;
    const entry =
      grouped.get(key) ??
      ({
        key,
        raceName: r.raceName,
        date: r.startDate,
        dateLabel: r.dateLabel,
        category: r.category,
        participants: [],
        unmatchedCount: 0,
        average: 0,
        seen: new Set<string>(),
      } as ReadinessRace & { seen: Set<string> });

    const raceDate = new Date(`${r.startDate}T00:00:00.000Z`);
    const windowStart = new Date(raceDate.getTime() - READINESS_WINDOW_DAYS * DAY_MS);
    for (const p of r.participants) {
      if (!p.memberId) {
        entry.unmatchedCount += 1;
        continue;
      }
      if (entry.seen.has(p.memberId)) continue;
      entry.seen.add(p.memberId);
      const dates = datesByMember.get(p.memberId) ?? [];
      entry.participants.push({
        memberId: p.memberId,
        name: p.name,
        count: dates.filter((d) => d >= windowStart && d < raceDate).length,
      });
    }
    grouped.set(key, entry);
  }

  return Array.from(grouped.values())
    .filter((r) => r.participants.length > 0)
    .map(({ seen: _seen, ...r }) => {
      const participants = r.participants.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ko"));
      const total = participants.reduce((sum, p) => sum + p.count, 0);
      return { ...r, participants, average: total / participants.length };
    })
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

// ─────────────────────────────────────────────────────────────
// ④ 개인별 종목 편중 — 이 회원이 참석한 세션의 종목 구성을 클럽 전체 세션 구성과 비교.
// 비율 = "그 종목이 포함된 세션에 참석한 횟수 ÷ 종목이 입력된 세션 참석 횟수".
// 복합 세션은 종목마다 세므로 비율 합이 100%를 넘을 수 있다.
// ─────────────────────────────────────────────────────────────

export type DisciplineMixRow = {
  value: string;
  label: string;
  memberCount: number;
  memberShare: number; // 0~1
  clubShare: number; // 0~1, 같은 연도 클럽 전체 세션 중 이 종목이 포함된 비율
};

export type MemberDisciplineMix = {
  year: number;
  attendedClassified: number; // 종목이 입력된 세션 참석 횟수
  rows: DisciplineMixRow[];
};

export async function getMemberDisciplineMix(
  memberId: string,
  year: number,
  today: Date = nowKst()
): Promise<MemberDisciplineMix> {
  const sessions = (await loadPastStatSessions(today)).filter((s) => s.date.getUTCFullYear() === year);
  const mine = sessions.filter((s) => s.attendances.some((a) => a.memberId === memberId));

  const club = computeDisciplineStats(sessions);
  const clubClassified = sessions.length - club.unclassifiedSessionCount;
  const me = computeDisciplineStats(mine);
  const myClassified = mine.length - me.unclassifiedSessionCount;

  return {
    year,
    attendedClassified: myClassified,
    rows: me.disciplines.map((d, i) => ({
      value: d.value,
      label: d.label,
      memberCount: d.sessionCount,
      memberShare: myClassified > 0 ? d.sessionCount / myClassified : 0,
      clubShare: clubClassified > 0 ? club.disciplines[i].sessionCount / clubClassified : 0,
    })),
  };
}
