import { prisma } from "@/lib/db";
import { ATTENDANCE_STAT_CATEGORIES } from "@/lib/constants";
import { computeDisciplineStats, type DisciplineStats } from "@/lib/discipline-stats";
import { getCompetitionRaces } from "@/lib/competitions";
import { nowKst } from "@/lib/now";
import type { MembershipStatus } from "@/generated/prisma/client";

// 분석 페이지(/analytics)용 집계 모음. 모든 "참석"은 대시보드와 같은 기준 — 정기훈련·공식행사의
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
  return prisma.trainingSession.findMany({
    where: { date: { lte: today }, category: { in: ATTENDANCE_STAT_CATEGORIES } },
    select: { id: true, date: true, disciplines: true, attendances: { select: { memberId: true } } },
    orderBy: { date: "asc" },
  });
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
// ① 이탈 위험 회원 — 활동 중(탈퇴회원 제외)인데 마지막 참석이 기준일 수 이상 지난 사람.
// "최근에 끊긴 사람"이 연락해서 다시 부르기 가장 쉬우므로 경과일이 짧은 순으로 보여준다.
// ─────────────────────────────────────────────────────────────

export type ChurnRow = {
  memberId: string;
  name: string;
  status: MembershipStatus;
  lastAttended: string | null;
  daysSince: number | null;
  recentCount: number; // 최근 180일 참석 횟수
  totalCount: number; // 전체 기간 참석 횟수
};

export type ChurnRisk = {
  thresholdDays: number;
  referenceDate: string | null; // 경과일 계산 기준 = 출석이 기록된 가장 최근 세션 날짜
  atRisk: ChurnRow[];
  neverAttended: ChurnRow[];
};

export async function getChurnRisk(today: Date = nowKst(), thresholdDays = 28): Promise<ChurnRisk> {
  const [members, sessions] = await Promise.all([
    prisma.member.findMany({ where: { isActive: true }, select: { id: true, name: true, membershipStatus: true } }),
    loadPastStatSessions(today),
  ]);
  const datesByMember = attendanceDatesByMember(sessions);

  // 경과일은 "오늘"이 아니라 출석이 마지막으로 기록된 세션 날짜 기준으로 잰다 — 운영진이 출석을
  // 아직 입력 안 한 기간 때문에 전원이 이탈 위험으로 잡히는 걸 막기 위해서.
  const recorded = sessions.filter((s) => s.attendances.length > 0);
  const reference = recorded.length > 0 ? recorded[recorded.length - 1].date : null;
  if (!reference) return { thresholdDays, referenceDate: null, atRisk: [], neverAttended: [] };
  const recentCutoff = new Date(reference.getTime() - 180 * DAY_MS);

  const rows: ChurnRow[] = members.map((m) => {
    const dates = datesByMember.get(m.id) ?? [];
    const last = dates.length > 0 ? dates[dates.length - 1] : null;
    return {
      memberId: m.id,
      name: m.name,
      status: m.membershipStatus,
      lastAttended: last ? isoDate(last) : null,
      daysSince: last ? daysBetween(reference, last) : null,
      recentCount: dates.filter((d) => d >= recentCutoff).length,
      totalCount: dates.length,
    };
  });

  return {
    thresholdDays,
    referenceDate: isoDate(reference),
    atRisk: rows
      .filter((r) => r.daysSince !== null && r.daysSince >= thresholdDays)
      .sort((a, b) => (a.daysSince ?? 0) - (b.daysSince ?? 0)),
    neverAttended: rows.filter((r) => r.daysSince === null).sort((a, b) => a.name.localeCompare(b.name, "ko")),
  };
}

// ─────────────────────────────────────────────────────────────
// ② 신입회원 정착도 — 회원 관리에서 "신입회원"으로 지정된 사람의 가입 후 첫 90일 참석 횟수.
// 가입일(joinedAt)이 없으면 첫 참석일을 가입일로 본다 (둘 다 없으면 회원 등록일).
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

export async function getNewcomerSettlement(today: Date = nowKst()): Promise<NewcomerRow[]> {
  const [members, sessions] = await Promise.all([
    prisma.member.findMany({
      where: { membershipStatus: "NEW" },
      select: { id: true, name: true, joinedAt: true, createdAt: true },
    }),
    loadPastStatSessions(today),
  ]);
  const datesByMember = attendanceDatesByMember(sessions);

  return members
    .map((m) => {
      const dates = datesByMember.get(m.id) ?? [];
      const joinedFromAttendance = !m.joinedAt && dates.length > 0;
      const joined = m.joinedAt ?? dates[0] ?? m.createdAt;
      const windowEnd = new Date(joined.getTime() + NEWCOMER_WINDOW_DAYS * DAY_MS);
      return {
        memberId: m.id,
        name: m.name,
        joined: isoDate(joined),
        joinedFromAttendance,
        daysSinceJoin: Math.max(daysBetween(today, joined), 0),
        first90Count: dates.filter((d) => d >= joined && d < windowEnd).length,
        totalCount: dates.filter((d) => d >= joined).length,
        lastAttended: dates.length > 0 ? isoDate(dates[dates.length - 1]) : null,
      };
    })
    .sort((a, b) => (a.joined < b.joined ? 1 : -1));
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
// 정기훈련·공식행사에 몇 번 나왔는지. 같은 대회의 거리별 부문(풀/하프 등)은 한 대회로 묶는다.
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
