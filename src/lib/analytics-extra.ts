import { prisma } from "@/lib/db";
import { ATTENDANCE_STAT_CATEGORIES } from "@/lib/constants";
import { getCompetitionRaces } from "@/lib/competitions";
import type { CompetitionRaceRow } from "@/lib/competitions-shared";
import { nowKst } from "@/lib/now";

// 분석 페이지 2차 집계 (2026.12 추가) — 회원별 연간 요약, 유지율, 연속 출석, 장소별 참석,
// 훈련담당별, 회원 등급별, 대회 동반 참가, 대회 신청·취소.
// 참석 기준은 analytics.ts와 같다: 정기훈련·공식행사·공식대회 중 이미 열렸고 출석이 입력된 훈련만.

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

function isStat(category: string) {
  return (ATTENDANCE_STAT_CATEGORIES as string[]).includes(category);
}

async function loadPastSessions(today: Date) {
  return prisma.trainingSession.findMany({
    where: { date: { lte: today } },
    select: {
      id: true,
      date: true,
      category: true,
      title: true,
      description: true,
      leaderName: true,
      swimKm: true,
      bikeKm: true,
      runKm: true,
      attendances: { select: { memberId: true, points: true } },
    },
    orderBy: { date: "asc" },
  });
}
type Session = Awaited<ReturnType<typeof loadPastSessions>>[number];

function counted(sessions: Session[]) {
  return sessions.filter((s) => isStat(s.category) && s.attendances.length > 0);
}

// 같은 대회의 코스(올림픽·하프 등)를 한 대회로 묶는다. 이름이 조금 달라도("…철인3종대회" / "…철인3종")
// 7일 안이면 같은 대회로 본다.
export function raceEventKey(races: CompetitionRaceRow[]): Map<string, string> {
  const norm = (name: string) => name.replace(/\s+/g, "").replace(/대회$/, "");
  const lastByName = new Map<string, { date: string; key: string }>();
  const out = new Map<string, string>();
  for (const r of [...races].sort((a, b) => a.startDate.localeCompare(b.startDate))) {
    const n = norm(r.raceName);
    const prev = lastByName.get(n);
    const near = prev && (Date.parse(r.startDate) - Date.parse(prev.date)) / 86400000 <= 7;
    const key = near ? prev.key : `${r.startDate}|${n}`;
    lastByName.set(n, { date: r.startDate, key });
    out.set(r.id, key);
  }
  return out;
}

function raceKm(r: CompetitionRaceRow): number {
  const sum = (r.swimKm ?? 0) + (r.bikeKm ?? 0) + (r.runKm ?? 0);
  if (sum > 0) return sum;
  const parsed = Number((r.totalKmDisplay ?? "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
}

function heldRaces(races: CompetitionRaceRow[], todayKey: string) {
  return races.filter((r) => r.startDate <= todayKey && !r.isPending && r.participants.length > 0);
}

// ─────────────────────────────────────────────────────────────
// 회원별 연간 요약 — 한 사람당 한 줄. 화면 표와 CSV가 같이 쓴다.
// ─────────────────────────────────────────────────────────────
export type MemberYearRow = {
  memberId: string;
  name: string;
  status: string;
  isActive: boolean;
  points: number;
  pointsRank: number | null;
  attendance: number; // 정기훈련·공식행사·공식대회
  regularCount: number; // 정기훈련만
  attendanceRate: number; // 열린 훈련 대비 참석 비율 (0~1)
  longestStreak: number; // 연속으로 참석한 훈련일 수
  trainingKm: number;
  raceCount: number; // 코스 기준
  raceKm: number;
  firstAttended: string | null;
  lastAttended: string | null;
};

export type MemberYearSummary = { year: number; sessionDays: number; rows: MemberYearRow[] };

export async function getMemberYearSummary(year: number, today: Date = nowKst()): Promise<MemberYearSummary> {
  const todayKey = isoDate(today);
  const [members, all, races] = await Promise.all([
    prisma.member.findMany({ select: { id: true, name: true, membershipStatus: true, isActive: true } }),
    loadPastSessions(today),
    getCompetitionRaces(year),
  ]);
  const yearSessions = all.filter((s) => s.date.getUTCFullYear() === year);
  const stat = counted(yearSessions);

  // 같은 날 두 번(런+수영) 열리면 하루로 묶어서 연속 출석을 센다
  const days = Array.from(new Set(stat.map((s) => isoDate(s.date)))).sort();
  const attendedDays = new Map<string, Set<string>>();
  for (const s of stat) {
    for (const a of s.attendances) {
      const set = attendedDays.get(a.memberId) ?? new Set<string>();
      set.add(isoDate(s.date));
      attendedDays.set(a.memberId, set);
    }
  }

  const acc = new Map<string, { points: number; attendance: number; regular: number; km: number }>();
  for (const s of yearSessions) {
    for (const a of s.attendances) {
      const e = acc.get(a.memberId) ?? { points: 0, attendance: 0, regular: 0, km: 0 };
      e.points += a.points;
      if (isStat(s.category)) {
        e.attendance += 1;
        if (s.category !== "OFFICIAL_COMPETITION") e.km += s.swimKm + s.bikeKm + s.runKm;
      }
      if (s.category === "REGULAR") e.regular += 1;
      acc.set(a.memberId, e);
    }
  }

  const raceAcc = new Map<string, { count: number; km: number }>();
  for (const r of heldRaces(races, todayKey)) {
    for (const p of r.participants) {
      if (!p.memberId) continue;
      const e = raceAcc.get(p.memberId) ?? { count: 0, km: 0 };
      e.count += 1;
      e.km += raceKm(r);
      raceAcc.set(p.memberId, e);
    }
  }

  const rows: MemberYearRow[] = members
    .map((m) => {
      const a = acc.get(m.id) ?? { points: 0, attendance: 0, regular: 0, km: 0 };
      const r = raceAcc.get(m.id) ?? { count: 0, km: 0 };
      const mine = attendedDays.get(m.id) ?? new Set<string>();
      let longest = 0;
      let run = 0;
      for (const d of days) {
        run = mine.has(d) ? run + 1 : 0;
        if (run > longest) longest = run;
      }
      const sorted = Array.from(mine).sort();
      return {
        memberId: m.id,
        name: m.name,
        status: m.membershipStatus as string,
        isActive: m.isActive,
        points: a.points,
        pointsRank: null as number | null,
        attendance: a.attendance,
        regularCount: a.regular,
        attendanceRate: days.length > 0 ? mine.size / days.length : 0,
        longestStreak: longest,
        trainingKm: Math.round(a.km * 10) / 10,
        raceCount: r.count,
        raceKm: Math.round(r.km * 10) / 10,
        firstAttended: sorted[0] ?? null,
        lastAttended: sorted[sorted.length - 1] ?? null,
      };
    })
    // 탈퇴했고 그 해 기록도 없는 사람은 뺀다
    .filter((r) => r.isActive || r.points > 0 || r.attendance > 0 || r.raceCount > 0)
    .sort((a, b) => b.points - a.points || b.attendance - a.attendance || a.name.localeCompare(b.name, "ko"));

  let rank = 0;
  rows.forEach((r, i) => {
    if (r.points <= 0) return;
    if (i === 0 || r.points !== rows[i - 1].points) rank = i + 1;
    r.pointsRank = rank;
  });

  return { year, sessionDays: days.length, rows };
}

// ─────────────────────────────────────────────────────────────
// 회원 유지 — 전년에 나온 사람 중 올해도 나온 사람, 새로 온 사람, 안 나온 사람.
// ─────────────────────────────────────────────────────────────
export type Retention = {
  year: number;
  hasPrev: boolean; // 전년 기록이 있는지
  prevCount: number;
  thisCount: number;
  retained: number;
  retentionRate: number; // retained / prevCount
  newcomers: Array<{ memberId: string; name: string; count: number }>;
  returned: Array<{ memberId: string; name: string; count: number }>;
  lost: Array<{ memberId: string; name: string; prevCount: number; lastAttended: string; isActive: boolean }>;
};

export async function getRetention(year: number, today: Date = nowKst()): Promise<Retention> {
  const [members, all] = await Promise.all([
    prisma.member.findMany({ select: { id: true, name: true, isActive: true } }),
    loadPastSessions(today),
  ]);
  const byId = new Map(members.map((m) => [m.id, m]));
  const cur = new Map<string, number>();
  const prev = new Map<string, number>();
  const earlier = new Set<string>();
  const last = new Map<string, string>();
  for (const s of counted(all)) {
    const y = s.date.getUTCFullYear();
    if (y > year) continue;
    for (const a of s.attendances) {
      if (y === year) cur.set(a.memberId, (cur.get(a.memberId) ?? 0) + 1);
      else if (y === year - 1) prev.set(a.memberId, (prev.get(a.memberId) ?? 0) + 1);
      else earlier.add(a.memberId);
      last.set(a.memberId, isoDate(s.date));
    }
  }
  const name = (id: string) => byId.get(id)?.name ?? "?";
  const retained = [...cur.keys()].filter((id) => prev.has(id)).length;
  const fresh = [...cur.entries()].filter(([id]) => !prev.has(id));
  const toRow = ([id, count]: [string, number]) => ({ memberId: id, name: name(id), count });
  return {
    year,
    hasPrev: prev.size > 0,
    prevCount: prev.size,
    thisCount: cur.size,
    retained,
    retentionRate: prev.size > 0 ? retained / prev.size : 0,
    newcomers: fresh.filter(([id]) => !earlier.has(id)).map(toRow).sort((a, b) => b.count - a.count),
    returned: fresh.filter(([id]) => earlier.has(id)).map(toRow).sort((a, b) => b.count - a.count),
    lost: [...prev.entries()]
      .filter(([id]) => !cur.has(id))
      .map(([id, prevCount]) => ({
        memberId: id,
        name: name(id),
        prevCount,
        lastAttended: last.get(id) ?? "",
        isActive: byId.get(id)?.isActive ?? false,
      }))
      .sort((a, b) => b.prevCount - a.prevCount),
  };
}

// ─────────────────────────────────────────────────────────────
// 장소별 참석 — 훈련 설명에 적힌 장소 이름으로 묶는다. 한 훈련에 장소가 둘이면 양쪽에 센다.
// ─────────────────────────────────────────────────────────────
const PLACES: Array<[string, RegExp]> = [
  ["호수공원·중앙공원", /호수공원|중앙공원/], // 런 뒤에 가는 청사 수영장은 같은 날 같은 훈련이라 따로 세지 않는다
  ["학나래교·숲뜰근린공원", /학나래교|숲뜰/],
  ["조치원 트랙", /조치원|세종시민운동장/],
  ["추목 수영장·자운대", /추목|자운대/], // 추목 수영장이 자운대 안에 있다
  ["마곡사", /마곡사/],
  ["오동리", /오동리/],
  ["참샘", /참샘/],
  ["금병산·바람재", /금병산|바람재/],
  ["이응교·합강", /이응교|합강/],
  ["고복저수지", /고복/],
  ["대청호", /대청호|대청댐/],
  ["수통골", /수통골/],
  ["베어트리파크", /베어트리/],
  ["캠퍼스고·산울동 트랙", /캠퍼스고|산울동/],
  ["세종보·항공대", /세종보|항공대/],
];

// 장소가 바뀐 훈련은 실제로 간 곳만 센다 — "A → B"는 B, "(기상 악화로 B 실시)"는 B
function actualPlaceText(text: string) {
  const moved = text.match(/기상\s*악화로\s*(.+?)\s*실시/);
  if (moved) return moved[1];
  const arrow = text.lastIndexOf("→");
  return arrow >= 0 ? text.slice(arrow + 1) : text;
}

export type PlaceRow = { place: string; sessions: number; total: number; average: number; max: number; min: number; last: string };

export async function getPlaceStats(year: number | null, today: Date = nowKst()): Promise<PlaceRow[]> {
  // 1월 1일 해맞이는 훈련 장소로 세지 않는다 (운영진 결정). 안전기원제처럼 훈련을 겸한 공식행사는 센다.
  const all = counted(await loadPastSessions(today)).filter(
    (s) => !/해맞이/.test(`${s.title ?? ""} ${s.description ?? ""}`) && (year === null || s.date.getUTCFullYear() === year)
  );
  const map = new Map<string, PlaceRow>();
  for (const s of all) {
    const text = actualPlaceText(`${s.title ?? ""} ${s.description ?? ""}`);
    for (const [place, re] of PLACES) {
      if (!re.test(text)) continue;
      const e = map.get(place) ?? { place, sessions: 0, total: 0, average: 0, max: 0, min: Infinity, last: "" };
      e.sessions += 1;
      e.total += s.attendances.length;
      e.max = Math.max(e.max, s.attendances.length);
      e.min = Math.min(e.min, s.attendances.length);
      e.last = isoDate(s.date);
      map.set(place, e);
    }
  }
  return Array.from(map.values())
    .map((e) => ({ ...e, average: e.total / e.sessions }))
    .sort((a, b) => b.sessions - a.sessions || b.average - a.average);
}

// ─────────────────────────────────────────────────────────────
// 훈련담당별 — 담당 횟수(계획 포함)와, 이미 열린 훈련의 평균 참석.
// ─────────────────────────────────────────────────────────────
export type LeaderRow = { name: string; planned: number; held: number; average: number | null };

export async function getLeaderStats(year: number, today: Date = nowKst()): Promise<LeaderRow[]> {
  const sessions = await prisma.trainingSession.findMany({
    where: {
      date: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) },
      leaderName: { not: null },
    },
    select: { date: true, leaderName: true, _count: { select: { attendances: true } } },
  });
  const map = new Map<string, { planned: number; held: number; total: number }>();
  for (const s of sessions) {
    const name = (s.leaderName ?? "").trim();
    if (!name || name.toUpperCase() === "X") continue;
    const e = map.get(name) ?? { planned: 0, held: 0, total: 0 };
    e.planned += 1;
    if (s.date <= today && s._count.attendances > 0) {
      e.held += 1;
      e.total += s._count.attendances;
    }
    map.set(name, e);
  }
  return Array.from(map.entries())
    .map(([name, e]) => ({ name, planned: e.planned, held: e.held, average: e.held > 0 ? e.total / e.held : null }))
    .sort((a, b) => b.planned - a.planned || a.name.localeCompare(b.name, "ko"));
}

// ─────────────────────────────────────────────────────────────
// 회원 등급별 참석 — 활동 중인 회원만.
// ─────────────────────────────────────────────────────────────
export type StatusRow = { status: string; members: number; attended: number; total: number; perMember: number };

export async function getStatusAttendance(year: number, today: Date = nowKst()): Promise<StatusRow[]> {
  const [members, all] = await Promise.all([
    prisma.member.findMany({ where: { isActive: true }, select: { id: true, membershipStatus: true } }),
    loadPastSessions(today),
  ]);
  const count = new Map<string, number>();
  for (const s of counted(all)) {
    if (s.date.getUTCFullYear() !== year) continue;
    for (const a of s.attendances) count.set(a.memberId, (count.get(a.memberId) ?? 0) + 1);
  }
  const map = new Map<string, StatusRow>();
  for (const m of members) {
    const status = m.membershipStatus as string;
    const e = map.get(status) ?? { status, members: 0, attended: 0, total: 0, perMember: 0 };
    const n = count.get(m.id) ?? 0;
    e.members += 1;
    e.total += n;
    if (n > 0) e.attended += 1;
    map.set(status, e);
  }
  return Array.from(map.values())
    .map((e) => ({ ...e, perMember: e.members > 0 ? e.total / e.members : 0 }))
    .sort((a, b) => b.members - a.members);
}

// ─────────────────────────────────────────────────────────────
// 대회 — 대회 수(코스 묶음), 같이 자주 나간 사람.
// ─────────────────────────────────────────────────────────────
export type RaceTogether = {
  eventCount: number;
  courseCount: number;
  pairs: Array<{ a: string; b: string; count: number }>;
};

export async function getRaceTogether(year: number, today: Date = nowKst()): Promise<RaceTogether> {
  const races = heldRaces(await getCompetitionRaces(year), isoDate(today));
  const keys = raceEventKey(races);
  const events = new Map<string, Map<string, string>>(); // 대회 → (사람 키 → 이름)
  for (const r of races) {
    const key = keys.get(r.id)!;
    const people = events.get(key) ?? new Map<string, string>();
    for (const p of r.participants) people.set(p.memberId ?? p.name.toLowerCase(), p.name);
    events.set(key, people);
  }
  const pairs = new Map<string, { a: string; b: string; count: number }>();
  for (const people of events.values()) {
    const list = Array.from(people.entries()).sort((x, y) => x[0].localeCompare(y[0]));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const k = `${list[i][0]}|${list[j][0]}`;
        const e = pairs.get(k) ?? { a: list[i][1], b: list[j][1], count: 0 };
        e.count += 1;
        pairs.set(k, e);
      }
    }
  }
  return {
    eventCount: events.size,
    courseCount: races.length,
    pairs: Array.from(pairs.values())
      .filter((p) => p.count >= 2)
      .sort((x, y) => y.count - x.count)
      .slice(0, 10),
  };
}

// ─────────────────────────────────────────────────────────────
// 대회 신청·취소 — 대회 계획에서 "참가"·"참가 취소"를 누른 기록.
// ─────────────────────────────────────────────────────────────
export type RaceChanges = {
  joins: number;
  leaves: number;
  races: Array<{ raceName: string; date: string; joins: number; leaves: number }>;
};

export async function getRaceChanges(year: number): Promise<RaceChanges> {
  const logs = await prisma.competitionAuditLog.findMany({
    where: { action: { in: ["JOIN", "LEAVE"] } },
    select: { action: true, raceId: true, raceSnapshot: true },
  });
  const map = new Map<string, { raceName: string; date: string; joins: number; leaves: number }>();
  let joins = 0;
  let leaves = 0;
  for (const log of logs) {
    let snap: { startDate?: string; raceName?: string; courseDetail?: string | null };
    try {
      snap = JSON.parse(log.raceSnapshot);
    } catch {
      continue;
    }
    const date = String(snap.startDate ?? "").slice(0, 10);
    if (!date.startsWith(String(year))) continue;
    const label =
      snap.courseDetail && snap.courseDetail !== snap.raceName ? `${snap.raceName} (${snap.courseDetail})` : String(snap.raceName ?? "");
    const key = `${date}|${label}`; // 지웠다 다시 만든 대회도 한 줄로
    const e = map.get(key) ?? { raceName: label, date, joins: 0, leaves: 0 };
    if (log.action === "JOIN") {
      e.joins += 1;
      joins += 1;
    } else {
      e.leaves += 1;
      leaves += 1;
    }
    map.set(key, e);
  }
  return {
    joins,
    leaves,
    races: Array.from(map.values())
      .filter((r) => r.leaves > 0)
      .sort((a, b) => b.leaves - a.leaves || a.date.localeCompare(b.date)),
  };
}
