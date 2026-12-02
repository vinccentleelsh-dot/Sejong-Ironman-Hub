import { getCompetitionRaces } from "@/lib/competitions";
import { todayDateStr } from "@/lib/dashboard-competitions";
import { RACE_CATEGORIES, splitParticipantNames } from "@/lib/competitions-shared";
import type { RankingRow, RankingRaceItem } from "@/lib/competitions-shared";

// 대회 "참가 순위" — 허브에 입력된 참가자 명단(participantsRaw) 기준으로 이름별 참가 횟수를 센다.
// 회원 명단과 매칭되지 않는 이름(게스트·동명이인 표기)도 그대로 센다 — /members/race-participation
// (회원 매칭 전용)과의 차이점이다.
// 참가이력과 참가계획은 나눠서 다룬다: 오늘(KST) 이후 대회는 순위에 넣지 않는다 (운영자 규칙).

export type RankingFilter = {
  category: string | null; // null = 전체 종목
  allThreeOnly: boolean; // 철인3종 선택 시에만 의미 있음 — 수영·자전거·달리기 모두 있는 대회만
  year: number | null; // null = 전체 기간
};

export type RankingOptions = { categories: string[]; years: number[] };

const isAllThree = (r: { swimKm: number | null; bikeKm: number | null; runKm: number | null }) =>
  (r.swimKm ?? 0) > 0 && (r.bikeKm ?? 0) > 0 && (r.runKm ?? 0) > 0;

export async function getRankingOptions(): Promise<RankingOptions> {
  const today = todayDateStr();
  const past = (await getCompetitionRaces()).filter((r) => r.startDate <= today);
  const present = new Set(past.map((r) => r.category));
  // 정해진 종목 순서를 먼저, DB에만 있는 새 종목은 뒤에 붙인다 (category는 자유 텍스트)
  const categories = [
    ...RACE_CATEGORIES.filter((c) => present.has(c)),
    ...Array.from(present)
      .filter((c) => !(RACE_CATEGORIES as readonly string[]).includes(c))
      .sort((a, b) => a.localeCompare(b, "ko")),
  ];
  const years = Array.from(new Set(past.map((r) => r.year))).sort((a, b) => b - a);
  return { categories, years };
}

export async function getAttendanceRanking(filter: RankingFilter): Promise<{ rows: RankingRow[]; raceCount: number }> {
  const today = todayDateStr();
  const races = (await getCompetitionRaces()).filter(
    (r) =>
      r.startDate <= today &&
      (filter.year === null || r.year === filter.year) &&
      (filter.category === null || r.category === filter.category) &&
      (!filter.allThreeOnly || isAllThree(r))
  );

  const byName = new Map<string, { name: string; races: RankingRaceItem[] }>();
  let raceCount = 0;
  for (const r of races) {
    const names = splitParticipantNames(r.participantsRaw);
    if (names.length === 0) continue;
    raceCount += 1;
    const item: RankingRaceItem = {
      id: r.id,
      date: r.startDate,
      raceName: r.raceName,
      courseDetail: r.courseDetail,
      category: r.category,
    };
    for (const name of names) {
      const key = name.toLowerCase();
      const entry = byName.get(key) ?? { name, races: [] };
      entry.races.push(item);
      byName.set(key, entry);
    }
  }

  const sorted = Array.from(byName.values())
    .map((v) => ({
      name: v.name,
      count: v.races.length,
      races: v.races.sort((a, b) => a.date.localeCompare(b.date)),
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ko"));

  // 동률은 같은 순위 — 다음 순위는 인원수만큼 건너뛴다 (1,2,2,4 — 기존 참가횟수 랭킹과 동일)
  let rank = 0;
  const rows = sorted.map((r, i) => {
    if (i === 0 || r.count !== sorted[i - 1].count) rank = i + 1;
    return { ...r, rank };
  });
  return { rows, raceCount };
}
