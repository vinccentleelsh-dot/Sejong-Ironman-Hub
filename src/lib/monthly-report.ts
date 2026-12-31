import { prisma } from "@/lib/db";
import { ATTENDANCE_STAT_CATEGORIES } from "@/lib/constants";
import { getCompetitionRaces } from "@/lib/competitions";
import { maskName } from "@/lib/mask";
import { nowKst } from "@/lib/now";
import { getMemberYearSummary, getPlaceStats, getRetention, raceEventKey } from "@/lib/analytics-extra";

// 관리자 페이지 "월간 리포트 출력" — 예전에 수작업(Gemini/NotebookLM)으로 만들었던
// "세종철인 가을 훈련 일기" PDF와 같은 구성(훈련 현황 → 이달의 세철포인트 TOP5 →
// 이달 대회 출전 소식 → 다음달 대회 예고)을 매달 버튼 한 번으로 뽑을 수 있게 자동화한다.
// 외부(카톡방 등)에 공유하는 게 목적인 출력물이라, 대시보드 비인증 뷰와 같은 원칙으로
// 참가자 실명은 서버에서부터 마스킹해서 내려보낸다(2026.09 결정).

function isStatCategory(category: string) {
  return (ATTENDANCE_STAT_CATEGORIES as string[]).includes(category);
}

function fmtDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

// 동점자는 같은 순위 + Top N 커트라인에 걸린 동점자는 잘라내지 않고 전부 포함한다
// (예: 5위가 3명 공동이면 5명이 아니라 7명이 나올 수 있음 — 경쟁 순위 표준 방식).
function topNWithTies<T extends { value: number }>(sorted: T[], n: number): Array<T & { rank: number }> {
  let end = Math.min(n, sorted.length);
  if (end > 0) {
    const cutoff = sorted[end - 1].value;
    while (end < sorted.length && sorted[end].value === cutoff) end++;
  }
  const top = sorted.slice(0, end);
  let rank = 0;
  return top.map((r, i) => {
    if (i === 0 || r.value !== top[i - 1].value) rank = i + 1;
    return { ...r, rank };
  });
}

export type MonthlyReport = {
  year: number;
  month: number; // 1-12
  nextYear: number;
  nextMonth: number;
  generatedAt: string; // "YYYY.MM.DD" (KST)

  training: {
    sessionCount: number;
    totalAttendance: number; // 누적 참석 연인원
    averageAttendance: number; // 회당 평균 참석
    maxAttendance: { count: number; date: string } | null;
    weekly: Array<{ date: string; count: number }>; // 이 달 정기훈련/공식행사 세션별 참석인원
  };

  pointsTop: Array<{ memberId: string; name: string; points: number; rank: number }>; // 이달 세철포인트 TOP5(동점 포함)

  finishedRaces: Array<{
    id: string;
    raceName: string;
    category: string;
    dateLabel: string;
    startDate: string;
    participantCount: number;
    participantNames: string[]; // 마스킹됨
  }>;

  upcomingRaces: Array<{
    id: string;
    raceName: string;
    category: string;
    dateLabel: string;
    startDate: string;
    participantCount: number;
  }>;
  upcomingTotalParticipants: number;
};

export async function getMonthlyReport(year: number, month: number): Promise<MonthlyReport> {
  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const nextMonthStart = new Date(Date.UTC(year, month, 1));
  const nextMonthDate = new Date(Date.UTC(year, month, 1)); // month는 1-based라 그대로 다음달 1일
  const nextYear = nextMonthDate.getUTCFullYear();
  const nextMonth = nextMonthDate.getUTCMonth() + 1;

  const today = nowKst();
  const todayKey = fmtDate(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())));

  // ---------------- 훈련 현황 ----------------
  const sessions = await prisma.trainingSession.findMany({
    where: { date: { gte: monthStart, lt: nextMonthStart, lte: today } },
    include: { attendances: { include: { member: true } } },
    orderBy: { date: "asc" },
  });
  // 아직 열리지 않았거나 출석이 입력되지 않은 훈련은 평균을 깎으므로 뺀다
  const statSessions = sessions.filter((s) => isStatCategory(s.category) && s.attendances.length > 0);

  const totalAttendance = statSessions.reduce((sum, s) => sum + s.attendances.length, 0);
  const averageAttendance = statSessions.length > 0 ? totalAttendance / statSessions.length : 0;

  let maxAttendance: MonthlyReport["training"]["maxAttendance"] = null;
  for (const s of statSessions) {
    if (!maxAttendance || s.attendances.length > maxAttendance.count) {
      maxAttendance = { count: s.attendances.length, date: fmtDate(s.date) };
    }
  }

  const weekly = statSessions.map((s) => ({ date: fmtDate(s.date), count: s.attendances.length }));

  // 이달 세철포인트 TOP5 — 항상 전체 카테고리(대회 포함) 기준, 대시보드와 동일 원칙
  const pointsByMember = new Map<string, { name: string; value: number }>();
  for (const s of sessions) {
    for (const a of s.attendances) {
      const entry = pointsByMember.get(a.memberId) ?? { name: a.member.name, value: 0 };
      entry.value += a.points;
      pointsByMember.set(a.memberId, entry);
    }
  }
  const sortedPoints = Array.from(pointsByMember.entries())
    .map(([memberId, v]) => ({ memberId, ...v }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value);
  const pointsTop = topNWithTies(sortedPoints, 5).map((r) => ({
    memberId: r.memberId,
    name: r.name,
    points: r.value,
    rank: r.rank,
  }));

  // ---------------- 이달 대회 출전 소식 (이미 열린 대회만) ----------------
  const thisYearRaces = await getCompetitionRaces(year);
  const monthKeyPrefix = `${year}-${String(month).padStart(2, "0")}`;
  const finishedRaces = thisYearRaces
    .filter((r) => r.startDate.startsWith(monthKeyPrefix) && !r.isPending && r.startDate <= todayKey)
    .map((r) => ({
      id: r.id,
      raceName: r.raceName,
      category: r.category,
      dateLabel: r.dateLabel,
      startDate: r.startDate,
      participantCount: r.participants.length,
      participantNames: r.participants.map((p) => maskName(p.name)),
    }));

  // ---------------- 다음달 대회 예고 (연도 경계 — 12월이면 다음해 1월도 조회) ----------------
  const upcomingRacesSource = nextYear === year ? thisYearRaces : await getCompetitionRaces(nextYear);
  const nextMonthKeyPrefix = `${nextYear}-${String(nextMonth).padStart(2, "0")}`;
  const upcomingRaces = upcomingRacesSource
    .filter((r) => r.startDate.startsWith(nextMonthKeyPrefix))
    .map((r) => ({
      id: r.id,
      raceName: r.raceName,
      category: r.category,
      dateLabel: r.dateLabel,
      startDate: r.startDate,
      participantCount: r.participants.length,
    }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const upcomingTotalParticipants = upcomingRaces.reduce((sum, r) => sum + r.participantCount, 0);

  return {
    year,
    month,
    nextYear,
    nextMonth,
    generatedAt: `${today.getUTCFullYear()}.${String(today.getUTCMonth() + 1).padStart(2, "0")}.${String(
      today.getUTCDate()
    ).padStart(2, "0")}`,
    training: { sessionCount: statSessions.length, totalAttendance, averageAttendance, maxAttendance, weekly },
    pointsTop,
    finishedRaces,
    upcomingRaces,
    upcomingTotalParticipants,
  };
}

export type AnnualReport = {
  year: number;
  generatedAt: string;
  isPartial: boolean; // 아직 끝나지 않은 해

  training: {
    sessionCount: number;
    totalAttendance: number;
    averageAttendance: number;
    attendeeCount: number; // 한 번이라도 참석한 회원 수
    maxAttendance: { count: number; date: string } | null;
    monthlyAverage: Array<{ date: string; label: string; count: number }>; // 월별 회당 평균 참석
    prev: { year: number; sessionCount: number; totalAttendance: number; averageAttendance: number } | null; // 전년 같은 기간
  };

  pointsTop: Array<{ memberId: string; name: string; points: number; rank: number }>;
  streakTop: Array<{ memberId: string; name: string; streak: number; attendance: number; rank: number }>;
  retention: { prevYear: number; prevCount: number; retained: number; rate: number; newcomers: number } | null;
  places: Array<{ place: string; sessions: number; average: number }>;

  races: {
    eventCount: number; // 대회 수 (같은 대회의 코스는 하나로)
    courseCount: number;
    totalParticipants: number; // 참가 연인원 (코스 기준)
    athleteCount: number; // 대회에 한 번이라도 나간 사람 수
    byCategory: Array<{ category: string; eventCount: number; participants: number }>;
    topAthletes: Array<{ name: string; count: number; rank: number }>; // 이름 마스킹
    topEvents: Array<{ key: string; raceName: string; category: string; dateLabel: string; participantCount: number }>;
  };

  next: { year: number; eventCount: number; totalParticipants: number };
};

export async function getAnnualReport(year: number): Promise<AnnualReport> {
  const today = nowKst();
  const todayKey = fmtDate(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())));

  // 전년 비교를 위해 두 해를 같이 읽는다. 아직 열리지 않았거나 출석이 입력되지 않은 훈련은 평균을 깎으므로 뺀다.
  const twoYears = (
    await prisma.trainingSession.findMany({
      where: { date: { gte: new Date(Date.UTC(year - 1, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } },
      include: { attendances: { include: { member: true } } },
      orderBy: { date: "asc" },
    })
  ).filter((s) => fmtDate(s.date) <= todayKey);
  const sessions = twoYears.filter((s) => s.date.getUTCFullYear() === year);
  const statSessions = sessions.filter((s) => isStatCategory(s.category) && s.attendances.length > 0);
  const totalAttendance = statSessions.reduce((sum, s) => sum + s.attendances.length, 0);

  // 전년은 "같은 날짜까지"만 — 올해가 아직 안 끝났어도 공정하게 비교된다
  const cutoff = todayKey.startsWith(String(year)) ? `${year - 1}${todayKey.slice(4)}` : `${year - 1}-12-31`;
  const prevSessions = twoYears.filter(
    (s) => s.date.getUTCFullYear() === year - 1 && fmtDate(s.date) <= cutoff && isStatCategory(s.category) && s.attendances.length > 0
  );
  const prevTotal = prevSessions.reduce((sum, s) => sum + s.attendances.length, 0);

  let maxAttendance: AnnualReport["training"]["maxAttendance"] = null;
  for (const s of statSessions) {
    if (!maxAttendance || s.attendances.length > maxAttendance.count) {
      maxAttendance = { count: s.attendances.length, date: fmtDate(s.date) };
    }
  }

  const monthlyAverage: AnnualReport["training"]["monthlyAverage"] = [];
  for (let m = 1; m <= 12; m++) {
    const key = `${year}-${String(m).padStart(2, "0")}`;
    const list = statSessions.filter((s) => fmtDate(s.date).startsWith(key));
    if (list.length === 0) continue;
    const avg = list.reduce((sum, s) => sum + s.attendances.length, 0) / list.length;
    monthlyAverage.push({ date: key, label: `${m}월`, count: Math.round(avg * 10) / 10 });
  }

  const points = new Map<string, { name: string; value: number }>();
  for (const s of sessions) {
    for (const a of s.attendances) {
      const entry = points.get(a.memberId) ?? { name: a.member.name, value: 0 };
      entry.value += a.points;
      points.set(a.memberId, entry);
    }
  }
  const pointsTop = topNWithTies(
    Array.from(points.entries())
      .map(([memberId, v]) => ({ memberId, ...v }))
      .filter((r) => r.value > 0)
      .sort((a, b) => b.value - a.value),
    10
  ).map((r) => ({ memberId: r.memberId, name: r.name, points: r.value, rank: r.rank }));

  const [summary, retention, places] = await Promise.all([
    getMemberYearSummary(year, today),
    getRetention(year, today),
    getPlaceStats(year, today),
  ]);
  const streakTop = topNWithTies(
    summary.rows
      .filter((r) => r.longestStreak > 0)
      .map((r) => ({ memberId: r.memberId, name: r.name, attendance: r.attendance, value: r.longestStreak }))
      .sort((a, b) => b.value - a.value || b.attendance - a.attendance),
    5
  ).map((r) => ({ memberId: r.memberId, name: r.name, streak: r.value, attendance: r.attendance, rank: r.rank }));

  // 대회 — 이미 열렸고 참가자가 적힌 것만. 같은 대회의 코스(올림픽·하프 등)는 한 대회로 묶는다.
  const races = (await getCompetitionRaces(year)).filter(
    (r) => r.startDate <= todayKey && !r.isPending && r.participants.length > 0
  );
  const eventKeys = raceEventKey(races);
  const athletes = new Map<string, { name: string; value: number }>();
  const categories = new Map<string, { events: Set<string>; participants: number }>();
  const events = new Map<string, { raceName: string; category: string; dateLabel: string; people: Set<string> }>();
  for (const r of races) {
    const key = eventKeys.get(r.id)!;
    const c = categories.get(r.category) ?? { events: new Set<string>(), participants: 0 };
    c.events.add(key);
    c.participants += r.participants.length;
    categories.set(r.category, c);
    const e = events.get(key) ?? { raceName: r.raceName, category: r.category, dateLabel: r.dateLabel, people: new Set<string>() };
    for (const p of r.participants) {
      const person = p.memberId ?? p.name.toLowerCase();
      e.people.add(person);
      const entry = athletes.get(person) ?? { name: p.name, value: 0 };
      entry.value += 1;
      athletes.set(person, entry);
    }
    events.set(key, e);
  }
  const topAthletes = topNWithTies(
    Array.from(athletes.values()).sort((a, b) => b.value - a.value),
    5
  ).map((r) => ({ name: maskName(r.name), count: r.value, rank: r.rank }));

  const nextRaces = await getCompetitionRaces(year + 1);

  return {
    year,
    generatedAt: todayKey.replace(/-/g, "."),
    isPartial: todayKey < `${year}-12-31`,
    training: {
      sessionCount: statSessions.length,
      totalAttendance,
      averageAttendance: statSessions.length > 0 ? totalAttendance / statSessions.length : 0,
      attendeeCount: new Set(statSessions.flatMap((s) => s.attendances.map((a) => a.memberId))).size,
      maxAttendance,
      monthlyAverage,
      prev:
        prevSessions.length > 0
          ? { year: year - 1, sessionCount: prevSessions.length, totalAttendance: prevTotal, averageAttendance: prevTotal / prevSessions.length }
          : null,
    },
    pointsTop,
    streakTop,
    retention: retention.hasPrev
      ? {
          prevYear: year - 1,
          prevCount: retention.prevCount,
          retained: retention.retained,
          rate: retention.retentionRate,
          newcomers: retention.newcomers.length + retention.returned.length,
        }
      : null,
    places: places.slice(0, 5).map((p) => ({ place: p.place, sessions: p.sessions, average: p.average })),
    races: {
      eventCount: events.size,
      courseCount: races.length,
      totalParticipants: races.reduce((sum, r) => sum + r.participants.length, 0),
      athleteCount: athletes.size,
      byCategory: Array.from(categories.entries())
        .map(([category, v]) => ({ category, eventCount: v.events.size, participants: v.participants }))
        .sort((a, b) => b.participants - a.participants),
      topAthletes,
      topEvents: Array.from(events.entries())
        .map(([key, e]) => ({ key, raceName: e.raceName, category: e.category, dateLabel: e.dateLabel, participantCount: e.people.size }))
        .sort((a, b) => b.participantCount - a.participantCount)
        .slice(0, 5),
    },
    next: {
      year: year + 1,
      eventCount: new Set(raceEventKey(nextRaces).values()).size,
      totalParticipants: nextRaces.reduce((sum, r) => sum + (r.isPending ? 0 : r.participants.length), 0),
    },
  };
}
