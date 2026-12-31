import DonutChart from "./DonutChart";
import type { DisciplineStats } from "@/lib/discipline-stats";

// 훈련 종목별 참가자 수 분석 — 대시보드(올해)와 연/월 히스토리(선택한 연·월)에서 같이 쓴다.
// 색은 대회 도넛과 같은 검증된 팔레트에서 "같은 종목엔 같은 색"으로 가져온다
// (수영=수영, 사이클=그란폰도, 런=마라톤, 트레일런=트레일러닝) — 화면 전체에서 색이 종목을 따라가도록.
const DISCIPLINE_COLOR: Record<string, string> = {
  SWIM: "var(--chart-swim)",
  BIKE: "var(--chart-granfondo)",
  RUN: "var(--chart-marathon)",
  TRAIL_RUN: "var(--chart-trail)",
};

export default function DisciplineStatsPanel({ stats }: { stats: DisciplineStats }) {
  const withData = stats.disciplines.filter((d) => d.sessionCount > 0);

  if (withData.length === 0) {
    return (
      <p className="text-sm text-ink-faint">
        {stats.unclassifiedSessionCount > 0
          ? `세션 ${stats.unclassifiedSessionCount}개에 종목이 입력되지 않아 분석할 수 없습니다 — 훈련계획에서 세션별 종목을 입력하면 자동 반영됩니다.`
          : "데이터 없음"}
      </p>
    );
  }

  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        <DonutChart
          title="종목별 참가자 수 (연인원)"
          unit="명"
          data={stats.disciplines.map((d) => ({
            label: d.label,
            value: d.participantCount,
            color: DISCIPLINE_COLOR[d.value] ?? "var(--ink-faint)",
          }))}
        />
        <DonutChart
          title="종목별 훈련 횟수"
          unit="회"
          data={stats.disciplines.map((d) => ({
            label: d.label,
            value: d.sessionCount,
            color: DISCIPLINE_COLOR[d.value] ?? "var(--ink-faint)",
          }))}
        />
      </div>

      <div className="overflow-x-auto mt-4">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b border-line-strong text-left">
              <th className="px-2 py-1.5 font-mono-brand text-[10.5px] uppercase text-ink-faint">종목</th>
              <th className="px-2 py-1.5 font-mono-brand text-[10.5px] uppercase text-ink-faint text-right">훈련</th>
              <th className="px-2 py-1.5 font-mono-brand text-[10.5px] uppercase text-ink-faint text-right">연인원</th>
              <th className="px-2 py-1.5 font-mono-brand text-[10.5px] uppercase text-ink-faint text-right">회당 평균</th>
              <th className="px-2 py-1.5 font-mono-brand text-[10.5px] uppercase text-ink-faint text-right">실인원</th>
            </tr>
          </thead>
          <tbody>
            {withData.map((d) => (
              <tr key={d.value} className="border-b border-line">
                <td className="px-2 py-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ backgroundColor: DISCIPLINE_COLOR[d.value] }} />
                    <span className="text-ink">{d.label}</span>
                  </span>
                </td>
                <td className="px-2 py-1.5 text-right font-mono-brand text-ink-soft [font-variant-numeric:tabular-nums]">{d.sessionCount}회</td>
                <td className="px-2 py-1.5 text-right font-mono-brand text-ink font-medium [font-variant-numeric:tabular-nums]">{d.participantCount}명</td>
                <td className="px-2 py-1.5 text-right font-mono-brand text-ink-soft [font-variant-numeric:tabular-nums]">
                  {(d.participantCount / d.sessionCount).toFixed(1)}명
                </td>
                <td className="px-2 py-1.5 text-right font-mono-brand text-ink-soft [font-variant-numeric:tabular-nums]">{d.uniqueMembers}명</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-ink-faint mt-2">
        * 정기훈련·공식행사·공식대회만 집계. 런+수영 같은 복합 세션은 포함된 종목마다 각각 셉니다 (그래서 종목별 합계가
        전체 참석자 수보다 클 수 있어요). 실인원은 그 종목에 한 번이라도 참가한 사람 수(중복 제외)입니다.
        {stats.unclassifiedSessionCount > 0 &&
          ` 종목이 입력 안 된 세션 ${stats.unclassifiedSessionCount}개(참석 ${stats.unclassifiedAttendance}명)는 제외했습니다.`}
      </p>
    </>
  );
}
