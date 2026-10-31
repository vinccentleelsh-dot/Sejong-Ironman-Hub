import { DISCIPLINE_OPTIONS } from "@/lib/constants";

// 훈련 종목별 참가자 수 분석 — 세션의 disciplines("SWIM,RUN" 같은 콤마 목록)와 그날 출석
// 기록으로 종목별 세션수·참가자 연인원·실인원(중복 제외)을 센다.
//
// 복합 세션(예: 런+수영 브릭)은 포함된 종목마다 각각 집계한다 — 그래서 종목별 연인원의 합은
// 실제 참석자 수보다 클 수 있다. 종목이 비어있는 세션(훈련계획에 종목을 아직 안 넣은 경우)은
// 억지로 추정하지 않고 "종목 미입력"으로 따로 센다 (가짜 정밀도 대신 정직한 누락).

export type DisciplineStat = {
  value: string; // "SWIM" | "BIKE" | "RUN" | "TRAIL_RUN"
  label: string; // 수영 | 사이클 | 런 | 트레일런
  sessionCount: number; // 그 종목이 포함된 세션 수
  participantCount: number; // 참가자 연인원 (그 종목 세션 출석 건수 합)
  uniqueMembers: number; // 한 번이라도 참가한 실인원
};

export type DisciplineStats = {
  disciplines: DisciplineStat[];
  unclassifiedSessionCount: number; // 종목 미입력 세션 수
  unclassifiedAttendance: number; // 그 세션들의 출석 연인원
};

type SessionLike = {
  disciplines: string | null;
  attendances: Array<{ memberId: string }>;
};

export function computeDisciplineStats(sessions: SessionLike[]): DisciplineStats {
  const acc = new Map<string, { sessionCount: number; participantCount: number; members: Set<string> }>(
    DISCIPLINE_OPTIONS.map((d) => [d.value, { sessionCount: 0, participantCount: 0, members: new Set<string>() }])
  );
  let unclassifiedSessionCount = 0;
  let unclassifiedAttendance = 0;

  for (const s of sessions) {
    const list = (s.disciplines ?? "").split(",").filter((d) => acc.has(d));
    if (list.length === 0) {
      unclassifiedSessionCount += 1;
      unclassifiedAttendance += s.attendances.length;
      continue;
    }
    for (const d of new Set(list)) {
      const entry = acc.get(d)!;
      entry.sessionCount += 1;
      entry.participantCount += s.attendances.length;
      for (const a of s.attendances) entry.members.add(a.memberId);
    }
  }

  return {
    disciplines: DISCIPLINE_OPTIONS.map((d) => {
      const e = acc.get(d.value)!;
      return {
        value: d.value,
        label: d.label,
        sessionCount: e.sessionCount,
        participantCount: e.participantCount,
        uniqueMembers: e.members.size,
      };
    }),
    unclassifiedSessionCount,
    unclassifiedAttendance,
  };
}
