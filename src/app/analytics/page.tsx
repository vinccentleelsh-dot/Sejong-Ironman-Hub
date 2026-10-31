import Link from "next/link";
import { redirect } from "next/navigation";
import { isSejongAuthed } from "@/lib/auth";
import { listAvailableYears } from "@/lib/archive";
import {
  getChurnRisk,
  getNewcomerSettlement,
  getYearOverYear,
  getMonthlyDisciplineMatrix,
  getRaceReadiness,
  NEWCOMER_WINDOW_DAYS,
  READINESS_WINDOW_DAYS,
  type PeriodStat,
} from "@/lib/analytics";
import { DISCIPLINE_OPTIONS, MEMBERSHIP_STATUS_LABELS } from "@/lib/constants";
import { RACE_CATEGORY_COLOR } from "@/lib/competitions-shared";
import { nowKst } from "@/lib/now";

export const dynamic = "force-dynamic";

const CARD =
  "bg-paper-raised border border-line rounded-sm p-4 shadow-[0_1px_2px_rgba(20,34,32,.06),0_8px_24px_-12px_rgba(20,34,32,.12)]";
const TH = "px-2 py-1.5 font-mono-brand text-[10.5px] uppercase text-ink-faint";
const NUM = "font-mono-brand [font-variant-numeric:tabular-nums]";

function fmt(n: number, digits = 0) {
  return n.toLocaleString("ko-KR", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className={CARD}>
      <p className="font-mono-brand text-[10.5px] tracking-wide uppercase text-accent">{title}</p>
      {note && <p className="text-xs text-ink-faint mt-1">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function MemberLink({ id, name }: { id: string; name: string }) {
  return (
    <Link href={`/members/${id}`} className="text-ink font-medium hover:text-accent hover:underline">
      {name}
    </Link>
  );
}

// 증감 표시 — 색만으로 의미를 전달하지 않도록 ▲▼ 기호와 숫자를 같이 쓴다
function Delta({ cur, prev, digits = 0, unit }: { cur: number; prev: number; digits?: number; unit: string }) {
  const diff = cur - prev;
  if (prev === 0 && cur === 0) return <span className="text-ink-faint">—</span>;
  const sign = diff > 0 ? "▲" : diff < 0 ? "▼" : "";
  const tone = diff > 0 ? "text-good" : diff < 0 ? "text-pending" : "text-ink-faint";
  return (
    <span className={`${tone} ${NUM}`}>
      {sign}
      {fmt(Math.abs(diff), digits)}
      {unit}
    </span>
  );
}

function PeriodCell({ s }: { s: PeriodStat | null }) {
  if (!s) return <span className="text-ink-faint">—</span>;
  return (
    <span className={NUM}>
      {s.sessions}회 · {s.attendance}명 · <span className="text-ink-soft">평균 {fmt(s.average, 1)}</span>
    </span>
  );
}

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  if (!(await isSejongAuthed())) redirect("/competitions/login?redirectTo=/analytics");

  const today = nowKst();
  const years = await listAvailableYears();
  const currentYear = today.getUTCFullYear();
  const params = await searchParams;
  const requested = params.year ? Number(params.year) : null;
  const year =
    requested && years.includes(requested) ? requested : years.includes(currentYear) ? currentYear : (years[0] ?? currentYear);

  const [churn, newcomers, yoy, matrix, readiness] = await Promise.all([
    getChurnRisk(today),
    getNewcomerSettlement(today),
    getYearOverYear(year, today),
    getMonthlyDisciplineMatrix(year, today),
    getRaceReadiness(year, today),
  ]);

  // 히트맵 강도 기준 — 그 해 월×종목 칸 중 최대 세션수
  const matrixMax = Math.max(1, ...matrix.flatMap((m) => m.stats.disciplines.map((d) => d.sessionCount)));
  const disciplinesInYear = DISCIPLINE_OPTIONS.filter((d) =>
    matrix.some((m) => m.stats.disciplines.find((x) => x.value === d.value)!.sessionCount > 0)
  );

  return (
    <div className="min-h-screen">
      <div className="max-w-3xl mx-auto px-4 py-8 flex flex-col gap-5">
        <header className="flex items-center justify-between border-b-2 border-ink pb-4">
          <div>
            <p className="font-mono-brand text-[11px] tracking-wide uppercase text-accent mb-1">
              <Link href="/" className="hover:underline">
                세종철인 훈련허브
              </Link>
            </p>
            <h1 className="font-display text-2xl text-ink">분석</h1>
            <p className="text-sm text-ink-soft mt-1">참석 통계는 정기훈련·공식행사 기준이에요 (대회 참가는 제외).</p>
          </div>
          <Link href="/" className="text-sm font-medium text-accent hover:underline">
            ← 대시보드
          </Link>
        </header>

        {/* ① 이탈 위험 */}
        <Section
          title={`이탈 위험 회원 · ${churn.thresholdDays / 7}주 이상 미참석`}
          note={`탈퇴회원을 뺀 활동 회원 중, 마지막 참석 후 4주 넘게 안 나온 사람이에요. 최근에 끊긴 사람부터 보여줘요 — 다시 부르기 가장 쉬운 순서. 경과일은 출석이 마지막으로 기록된 세션(${churn.referenceDate ?? "없음"}) 기준이라, 출석 입력이 밀려 있어도 전원이 잡히지 않아요.`}
        >
          {churn.atRisk.length === 0 ? (
            <p className="text-sm text-ink-faint">해당하는 회원이 없어요.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-line-strong text-left">
                    <th className={TH}>이름</th>
                    <th className={TH}>구분</th>
                    <th className={TH}>마지막 참석</th>
                    <th className={`${TH} text-right`}>경과</th>
                    <th className={`${TH} text-right`}>최근 6개월</th>
                  </tr>
                </thead>
                <tbody>
                  {churn.atRisk.map((r) => (
                    <tr key={r.memberId} className="border-b border-line">
                      <td className="px-2 py-1.5">
                        <MemberLink id={r.memberId} name={r.name} />
                      </td>
                      <td className="px-2 py-1.5 text-xs text-ink-soft">{MEMBERSHIP_STATUS_LABELS[r.status]}</td>
                      <td className={`px-2 py-1.5 text-ink-soft ${NUM}`}>{r.lastAttended}</td>
                      <td className={`px-2 py-1.5 text-right text-ink ${NUM}`}>{r.daysSince}일</td>
                      <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{r.recentCount}회</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {churn.neverAttended.length > 0 && (
            <details className="mt-3">
              <summary className="text-xs text-ink-faint cursor-pointer">
                참석 기록이 한 번도 없는 활동 회원 {churn.neverAttended.length}명
              </summary>
              <p className="text-sm mt-2 flex flex-wrap gap-x-3 gap-y-1">
                {churn.neverAttended.map((r) => (
                  <MemberLink key={r.memberId} id={r.memberId} name={r.name} />
                ))}
              </p>
            </details>
          )}
        </Section>

        {/* ② 신입회원 정착도 */}
        <Section
          title="신입회원 정착도"
          note={`회원 관리에서 '신입회원'으로 지정된 사람의 가입 후 첫 ${NEWCOMER_WINDOW_DAYS}일 참석 횟수예요.`}
        >
          {newcomers.length === 0 ? (
            <p className="text-sm text-ink-faint">
              신입회원으로 지정된 사람이 없어요 — 훈련계획 페이지의 회원 관리에서 신입회원으로 바꾸면 여기 나타나요.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-line-strong text-left">
                    <th className={TH}>이름</th>
                    <th className={TH}>가입</th>
                    <th className={`${TH} text-right`}>첫 {NEWCOMER_WINDOW_DAYS}일</th>
                    <th className={`${TH} text-right`}>가입 후 전체</th>
                    <th className={TH}>마지막 참석</th>
                  </tr>
                </thead>
                <tbody>
                  {newcomers.map((r) => (
                    <tr key={r.memberId} className="border-b border-line">
                      <td className="px-2 py-1.5">
                        <MemberLink id={r.memberId} name={r.name} />
                      </td>
                      <td className={`px-2 py-1.5 text-ink-soft ${NUM}`}>
                        {r.joined}
                        {r.joinedFromAttendance && <span className="text-[10px] text-ink-faint ml-1">(첫 참석일)</span>}
                        <span className="block text-[10px] text-ink-faint">{r.daysSinceJoin}일 경과</span>
                      </td>
                      <td className={`px-2 py-1.5 text-right text-ink font-medium ${NUM}`}>
                        {r.first90Count}회
                        {r.daysSinceJoin < NEWCOMER_WINDOW_DAYS && (
                          <span className="block text-[10px] text-ink-faint font-normal">진행 중</span>
                        )}
                      </td>
                      <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{r.totalCount}회</td>
                      <td className={`px-2 py-1.5 text-ink-soft ${NUM}`}>{r.lastAttended ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        {/* 연도 선택 — 아래 섹션부터 연도별 */}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs text-ink-faint mr-1">아래 분석 연도</span>
          {years.map((y) => (
            <Link
              key={y}
              href={`/analytics?year=${y}`}
              className={`text-sm font-medium px-3 py-1.5 rounded-sm border ${
                y === year ? "bg-accent text-accent-ink border-accent" : "border-line text-ink-soft hover:bg-paper-raised"
              }`}
            >
              {y}년
            </Link>
          ))}
        </div>

        {/* ③ 전년 대비 */}
        <Section title={`전년 대비 · ${yoy.year}년 vs ${yoy.prevYear}년`} note="회 = 세션 수, 명 = 참석 연인원, 평균 = 회당 평균 참석.">
          <div className="flex flex-wrap gap-3 mb-4">
            <div className="flex-1 min-w-[200px] bg-paper border border-line rounded-sm p-3">
              <p className="text-xs text-ink-faint mb-1">
                {yoy.year}년 ({yoy.cutoffLabel})
              </p>
              <PeriodCell s={yoy.curToDate} />
            </div>
            <div className="flex-1 min-w-[200px] bg-paper border border-line rounded-sm p-3">
              <p className="text-xs text-ink-faint mb-1">
                {yoy.prevYear}년 같은 기간
              </p>
              <PeriodCell s={yoy.prevSamePeriod.sessions > 0 ? yoy.prevSamePeriod : null} />
            </div>
            <div className="flex-1 min-w-[160px] bg-paper border border-line rounded-sm p-3">
              <p className="text-xs text-ink-faint mb-1">증감</p>
              {yoy.prevSamePeriod.sessions === 0 ? (
                <span className="text-sm text-ink-faint">{yoy.prevYear}년 데이터 없음</span>
              ) : (
                <span className="text-sm flex flex-wrap gap-x-3">
                  <Delta cur={yoy.curToDate.attendance} prev={yoy.prevSamePeriod.attendance} unit="명" />
                  <span className="text-ink-faint">평균</span>
                  <Delta cur={yoy.curToDate.average} prev={yoy.prevSamePeriod.average} digits={1} unit="명" />
                </span>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-line-strong text-left">
                  <th className={TH}>월</th>
                  <th className={TH}>{yoy.year}년</th>
                  <th className={TH}>{yoy.prevYear}년</th>
                  <th className={`${TH} text-right`}>연인원 증감</th>
                </tr>
              </thead>
              <tbody>
                {yoy.months.map((m) => (
                  <tr key={m.month} className="border-b border-line">
                    <td className={`px-2 py-1.5 text-ink-soft ${NUM}`}>{m.month}월</td>
                    <td className="px-2 py-1.5">
                      <PeriodCell s={m.cur} />
                    </td>
                    <td className="px-2 py-1.5">
                      <PeriodCell s={m.prev} />
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {m.cur && m.prev ? (
                        <Delta cur={m.cur.attendance} prev={m.prev.attendance} unit="명" />
                      ) : (
                        <span className="text-ink-faint">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        {/* ⑥ 월별 종목 분포 */}
        <Section
          title={`${year}년 월별 종목 분포`}
          note="칸이 진할수록 그 달에 그 종목 훈련이 많았던 거예요. 숫자는 훈련 횟수 · 참가 연인원 (복합 세션은 종목마다 각각 셈)."
        >
          {disciplinesInYear.length === 0 ? (
            <p className="text-sm text-ink-faint">종목이 입력된 세션이 없어요.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-separate border-spacing-1">
                <thead>
                  <tr className="text-left">
                    <th className={TH}>월</th>
                    {disciplinesInYear.map((d) => (
                      <th key={d.value} className={`${TH} text-center`}>
                        {d.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matrix.map((m) => (
                    <tr key={m.month}>
                      <td className={`px-2 py-1 text-ink-soft ${NUM}`}>{m.month}월</td>
                      {disciplinesInYear.map((d) => {
                        const cell = m.stats.disciplines.find((x) => x.value === d.value)!;
                        const pct = Math.round((cell.sessionCount / matrixMax) * 100);
                        const strong = pct >= 55;
                        return (
                          <td
                            key={d.value}
                            title={`${m.month}월 ${d.label}: ${cell.sessionCount}회 · ${cell.participantCount}명`}
                            className={`rounded-sm px-2 py-1.5 text-center text-xs ${NUM} ${
                              cell.sessionCount === 0 ? "text-ink-faint" : strong ? "text-accent-ink" : "text-ink"
                            }`}
                            style={{
                              backgroundColor:
                                cell.sessionCount === 0 ? "var(--paper)" : `color-mix(in srgb, var(--accent) ${Math.max(pct, 12)}%, var(--paper))`,
                            }}
                          >
                            {cell.sessionCount === 0 ? "—" : `${cell.sessionCount}회 · ${cell.participantCount}명`}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        {/* ⑤ 대회 전 준비도 */}
        <Section
          title={`${year}년 대회 전 훈련 준비도`}
          note={`이미 열린 대회의 참가자가 대회 전 ${READINESS_WINDOW_DAYS / 7}주 동안 정기훈련·공식행사에 몇 번 나왔는지예요. 회원 명단과 이름이 매칭된 참가자만 셉니다.`}
        >
          {readiness.length === 0 ? (
            <p className="text-sm text-ink-faint">이 연도에 집계할 수 있는 대회가 없어요.</p>
          ) : (
            <ul className="divide-y divide-line">
              {readiness.map((r) => {
                const c = RACE_CATEGORY_COLOR[r.category] ?? { text: "var(--ink-soft)", bg: "var(--line)" };
                return (
                  <li key={r.key} className="py-2.5">
                    <details>
                      <summary className="cursor-pointer list-none flex items-center gap-2 flex-wrap text-sm">
                        <span className={`text-ink-faint whitespace-nowrap ${NUM}`}>{r.dateLabel}</span>
                        <span
                          className="text-[11px] font-medium px-1.5 py-0.5 rounded-sm whitespace-nowrap"
                          style={{ color: c.text, backgroundColor: c.bg }}
                        >
                          {r.category}
                        </span>
                        <span className="text-ink font-medium">{r.raceName}</span>
                        <span className={`ml-auto text-ink ${NUM}`}>
                          평균 {fmt(r.average, 1)}회
                          <span className="text-ink-faint text-xs"> · {r.participants.length}명</span>
                        </span>
                      </summary>
                      <p className="text-xs text-ink-soft mt-1.5 leading-relaxed">
                        {r.participants.map((p, i) => (
                          <span key={p.memberId}>
                            {i > 0 && ", "}
                            <Link href={`/members/${p.memberId}`} className="hover:text-accent hover:underline">
                              {p.name}
                            </Link>{" "}
                            <span className={NUM}>{p.count}회</span>
                          </span>
                        ))}
                        {r.unmatchedCount > 0 && (
                          <span className="text-ink-faint"> · 명단 미매칭 {r.unmatchedCount}명 제외</span>
                        )}
                      </p>
                    </details>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        <footer className="text-center text-xs text-ink-faint font-mono-brand pt-4 pb-8">세종철인 훈련허브 · 분석</footer>
      </div>
    </div>
  );
}
