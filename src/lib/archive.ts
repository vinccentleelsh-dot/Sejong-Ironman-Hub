import { prisma } from "@/lib/db";
import { ATTENDANCE_STAT_CATEGORIES } from "@/lib/constants";
import { computeDisciplineStats, type DisciplineStats } from "@/lib/discipline-stats";
import { nowKst } from "@/lib/now";

// 연/월 히스토리 아카이브 — 메인 대시보드(올해/이번달 "실시간" 기준)와 달리, 특정 연도·월을
// 고정해서 그 기간만 조회한다. 단, 아직 오지 않은 세션은 참석자가 0명인 게 당연하므로
// 실제 오늘 날짜 이후는 항상 제외한다 (메인 대시보드와 동일한 원칙).
//
// 참석인원 통계(참석자수·평균·최다·월별추이·세션목록)는 정기훈련/공식행사만 집계한다.
// 대회(COMPETITION) 참가 기록은 세철포인트 계산에만 사용한다 (메인 대시보드와 동일 원칙,
// ATTENDANCE_STAT_CATEGORIES 참고). 세철포인트 랭킹은 항상 전체 카테고리 기준.

function isStatCategory(category: string) {
  return (ATTENDANCE_STAT_CATEGORIES as string[]).includes(category);
}

export type MonthBreakdown = {
  month: number; // 1-12
  hasSessions: boolean;
  sessionCount: number;
  totalAttendance: number;
  averageAttendance: number;
};

export type YearSummary = {
  year: number;
  sessionCount: number;
  totalAttendance: number;
  averageAttendance: number;
  maxSingleDayAttendance: { count: number; date: string } | null;
  pointsLeaderboard: Array<{ memberId: string; name: string; points: number }>;
  regularSessionCount: number; // 그 해 정기훈련 중 참석 기록이 입력된 횟수
  regularRanking: Array<{ memberId: string; name: string; count: number; rank: number }>; // 정기훈련만, 동점은 같은 순위
  months: MonthBreakdown[];
  disciplineStats: DisciplineStats;
};

export type MonthSessionRow = {
  id: string;
  date: string;
  category: string;
  title: string | null;
  attendeeCount: number;
  attendees: Array<{ memberId: string; name: string }>;
};

export type MonthSummary = {
  year: number;
  month: number;
  sessionCount: number;
  totalAttendance: number;
  averageAttendance: number;
  attendanceLeaderboard: Array<{ memberId: string; name: string; count: number }>;
  pointsLeaderboard: Array<{ memberId: string; name: string; points: number }>;
  sessions: MonthSessionRow[];
  disciplineStats: DisciplineStats;
};

export async function listAvailableYears(): Promise<number[]> {
  const sessions = await prisma.trainingSession.findMany({ select: { date: true } });
  const years = new Set(sessions.map((s) => s.date.getUTCFullYear()));
  return Array.from(years).sort((a, b) => b - a); // 최신 연도 먼저
}

function fmtDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

export async function getYearSummary(year: number, today: Date = nowKst()): Promise<YearSummary> {
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const nextYearStart = new Date(Date.UTC(year + 1, 0, 1));

  const allSessions = await prisma.trainingSession.findMany({
    where: { date: { gte: yearStart, lt: nextYearStart, lte: today } },
    include: { attendances: { include: { member: true } } },
    orderBy: { date: "asc" },
  });
  const sessions = allSessions.filter((s) => isStatCategory(s.category) && s.attendances.length > 0);

  const totalAttendance = sessions.reduce((sum, s) => sum + s.attendances.length, 0);
  const averageAttendance = sessions.length > 0 ? totalAttendance / sessions.length : 0;

  let maxSingleDayAttendance: YearSummary["maxSingleDayAttendance"] = null;
  for (const s of sessions) {
    if (!maxSingleDayAttendance || s.attendances.length > maxSingleDayAttendance.count) {
      maxSingleDayAttendance = { count: s.attendances.length, date: fmtDate(s.date) };
    }
  }

  // 세철포인트는 전체 카테고리(대회 포함) 기준
  const pointsByMember = new Map<string, { name: string; points: number }>();
  for (const s of allSessions) {
    for (const a of s.attendances) {
      const entry = pointsByMember.get(a.memberId) ?? { name: a.member.name, points: 0 };
      entry.points += a.points;
      pointsByMember.set(a.memberId, entry);
    }
  }
  const pointsLeaderboard = Array.from(pointsByMember.entries())
    .map(([memberId, v]) => ({ memberId, name: v.name, points: v.points }))
    .sort((a, b) => b.points - a.points)
    .slice(0, 10);

  // 정기훈련 참가횟수 순위 — 공식행사·대회·자율훈련은 세지 않는다 (2026.11 요청).
  const regularSessions = allSessions.filter((s) => s.category === "REGULAR");
  const regularByMember = new Map<string, { name: string; count: number }>();
  for (const s of regularSessions) {
    for (const a of s.attendances) {
      const entry = regularByMember.get(a.memberId) ?? { name: a.member.name, count: 0 };
      entry.count += 1;
      regularByMember.set(a.memberId, entry);
    }
  }
  const regularSorted = Array.from(regularByMember.entries())
    .map(([memberId, v]) => ({ memberId, name: v.name, count: v.count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ko"));
  // 동점자는 같은 순위 (1,2,2,4 방식)
  let regularRank = 0;
  const regularRanking = regularSorted.map((r, i) => {
    if (i === 0 || r.count !== regularSorted[i - 1].count) regularRank = i + 1;
    return { ...r, rank: regularRank };
  });

  const months: MonthBreakdown[] = [];
  for (let m = 1; m <= 12; m++) {
    const inMonth = sessions.filter((s) => s.date.getUTCMonth() + 1 === m);
    const monthTotal = inMonth.reduce((sum, s) => sum + s.attendances.length, 0);
    months.push({
      month: m,
      hasSessions: inMonth.length > 0,
      sessionCount: inMonth.length,
      totalAttendance: monthTotal,
      averageAttendance: inMonth.length > 0 ? monthTotal / inMonth.length : 0,
    });
  }

  return {
    year,
    sessionCount: sessions.length,
    totalAttendance,
    averageAttendance,
    maxSingleDayAttendance,
    pointsLeaderboard,
    regularSessionCount: regularSessions.filter((s) => s.attendances.length > 0).length,
    regularRanking,
    months,
    disciplineStats: computeDisciplineStats(sessions),
  };
}

export async function getMonthSummary(
  year: number,
  month: number,
  today: Date = nowKst()
): Promise<MonthSummary> {
  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const nextMonthStart = new Date(Date.UTC(year, month, 1));

  const allSessions = await prisma.trainingSession.findMany({
    where: { date: { gte: monthStart, lt: nextMonthStart, lte: today } },
    include: { attendances: { include: { member: true } } },
    orderBy: { date: "asc" },
  });
  const sessions = allSessions.filter((s) => isStatCategory(s.category));

  const totalAttendance = sessions.reduce((sum, s) => sum + s.attendances.length, 0);
  const counted = sessions.filter((s) => s.attendances.length > 0);
  const averageAttendance = counted.length > 0 ? totalAttendance / counted.length : 0;

  const attendanceCount = new Map<string, { name: string; count: number }>();
  for (const s of sessions) {
    for (const a of s.attendances) {
      const entry = attendanceCount.get(a.memberId) ?? { name: a.member.name, count: 0 };
      entry.count += 1;
      attendanceCount.set(a.memberId, entry);
    }
  }
  const attendanceLeaderboard = Array.from(attendanceCount.entries())
    .map(([memberId, v]) => ({ memberId, name: v.name, count: v.count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  // 세철포인트는 전체 카테고리(대회 포함) 기준
  const pointsSum = new Map<string, { name: string; points: number }>();
  for (const s of allSessions) {
    for (const a of s.attendances) {
      const entry = pointsSum.get(a.memberId) ?? { name: a.member.name, points: 0 };
      entry.points += a.points;
      pointsSum.set(a.memberId, entry);
    }
  }
  const pointsLeaderboard = Array.from(pointsSum.entries())
    .map(([memberId, v]) => ({ memberId, name: v.name, points: v.points }))
    .sort((a, b) => b.points - a.points)
    .slice(0, 5);

  return {
    year,
    month,
    sessionCount: counted.length,
    totalAttendance,
    averageAttendance,
    attendanceLeaderboard,
    pointsLeaderboard,
    sessions: sessions.map((s) => ({
      id: s.id,
      date: fmtDate(s.date),
      category: s.category,
      title: s.title,
      attendeeCount: s.attendances.length,
      attendees: s.attendances
        .map((a) => ({ memberId: a.memberId, name: a.member.name }))
        .sort((a, b) => a.name.localeCompare(b.name, "ko")),
    })),
    disciplineStats: computeDisciplineStats(sessions),
  };
}
