import Link from "next/link";
import { redirect } from "next/navigation";
import { isAdmin } from "@/lib/auth";
import { listAvailableYears } from "@/lib/archive";
import {
  getChurnRisk,
  LAPSE_DROP_DIVISOR,
  LAPSE_MIN_DAYS,
  LAPSE_MIN_PREV,
  LAPSE_RACE_DAYS,
  type ChurnRow,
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
import {
  getMemberYearSummary,
  getRetention,
  getPlaceStats,
  getLeaderStats,
  getStatusAttendance,
  getRaceTogether,
  getRaceChanges,
} from "@/lib/analytics-extra";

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

// 참석이 끊긴 회원 표 — 묶음마다 같은 모양으로 쓴다
function LapseTable({ heading, hint, rows, showRaces = false }: { heading: string; hint: string; rows: ChurnRow[]; showRaces?: boolean }) {
  return (
    <div>
      {heading && (
        <p className="text-sm font-medium text-ink">
          {heading} <span className={`text-ink-faint ${NUM}`}>{rows.length}명</span>
        </p>
      )}
      {hint && <p className="text-xs text-ink-faint mt-0.5">{hint}</p>}
      {rows.length === 0 ? (
        <p className="text-sm text-ink-faint mt-2">해당하는 회원이 없어요.</p>
      ) : (
        <div className="overflow-x-auto mt-2">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-line-strong text-left">
                <th className={TH}>이름</th>
                <th className={TH}>구분</th>
                <th className={TH}>마지막 참석</th>
                <th className={`${TH} text-right`}>경과</th>
                <th className={`${TH} text-right`}>앞선 6개월</th>
                <th className={`${TH} text-right`}>최근 6개월</th>
                {showRaces && <th className={`${TH} text-right`}>최근 대회</th>}
                {showRaces && <th className={`${TH} text-right`}>신청 대회</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.memberId} className="border-b border-line">
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    <MemberLink id={r.memberId} name={r.name} />
                  </td>
                  <td className="px-2 py-1.5 text-xs text-ink-soft whitespace-nowrap">{MEMBERSHIP_STATUS_LABELS[r.status]}</td>
                  <td className={`px-2 py-1.5 text-ink-soft ${NUM}`}>{r.lastAttended}</td>
                  <td className={`px-2 py-1.5 text-right text-ink ${NUM}`}>{r.daysSince}일</td>
                  <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{r.prevCount}회</td>
                  <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{r.recentCount}회</td>
                  {showRaces && <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{r.recentRaces}개</td>}
                  {showRaces && <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{r.upcomingRaces}개</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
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
  // 분석은 운영진만 본다 (2026.12 결정) — 회원 인증만으로는 열리지 않는다
  if (!(await isAdmin())) redirect("/admin/login?redirectTo=/analytics");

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

  const [summary, retention, places, leaders, statuses, together, changes] = await Promise.all([
    getMemberYearSummary(year, today),
    getRetention(year, today),
    getPlaceStats(year, today),
    getLeaderStats(year, today),
    getStatusAttendance(year, today),
    getRaceTogether(year, today),
    getRaceChanges(year),
  ]);
  const streakTop = summary.rows
    .filter((r) => r.longestStreak > 0)
    .sort((a, b) => b.longestStreak - a.longestStreak || b.attendance - a.attendance)
    .slice(0, 10);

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
            <p className="text-sm text-ink-soft mt-1">참석 통계는 정기훈련·공식행사·공식대회 기준이에요 (대회 참가는 제외).</p>
          </div>
          <Link href="/" className="text-sm font-medium text-accent hover:underline">
            ← 대시보드
          </Link>
        </header>

        <Link
          href={`/analytics/members?year=${year}`}
          className={`${CARD} flex items-center justify-between gap-3 hover:border-ink`}
        >
          <span>
            <span className="block text-ink font-medium">{year}년 회원별 요약표</span>
            <span className="block text-xs text-ink-faint mt-0.5">
              한 사람당 포인트·참석·연속 출석·거리·대회 횟수를 한 줄로. 엑셀용 파일로 받을 수 있어요.
            </span>
          </span>
          <span className="text-accent text-sm font-medium shrink-0">열기 →</span>
        </Link>

        {/* ① 참석이 끊긴 회원 */}
        <Section
          title="참석이 끊긴 회원"
          note={`꾸준히 나오다가 크게 줄어든 사람만 보여줘요. 기준: 앞선 6개월에 ${LAPSE_MIN_PREV}번 이상 참석 → 최근 6개월은 그 ${LAPSE_DROP_DIVISOR}분의 1 이하 → ${LAPSE_MIN_DAYS / 7}주 넘게 미참석. 원래 가끔 나오는 사람은 넣지 않아요. 경과일은 출석이 마지막으로 기록된 날(${churn.referenceDate ?? "없음"}) 기준이에요.`}
        >
          <LapseTable
            heading="발길이 끊긴 회원"
            hint={`훈련도 줄고, 최근 ${LAPSE_RACE_DAYS}일 대회 출전과 앞으로 신청한 대회도 없어요.`}
            rows={churn.lapsed}
          />
          <div className="mt-4">
            <LapseTable
              heading="훈련만 뜸한 회원"
              hint="훈련은 줄었지만 최근 대회에 나갔거나 앞으로 대회를 신청했어요."
              rows={churn.trainingOnly}
              showRaces
            />
          </div>
          {churn.longAbsent.length > 0 && (
            <details className="mt-4">
              <summary className="text-xs text-ink-faint cursor-pointer">
                최근 1년 동안 참석이 없는 활동 회원 {churn.longAbsent.length}명
              </summary>
              <div className="mt-2">
                <LapseTable heading="" hint="" rows={churn.longAbsent} showRaces />
              </div>
            </details>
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
          note={`최근 1년 안에 들어온 사람의 가입 후 첫 ${NEWCOMER_WINDOW_DAYS}일 참석 횟수예요. 가입일이 없으면 첫 참석일로 봐요.`}
        >
          {newcomers.length === 0 ? (
            <p className="text-sm text-ink-faint">
              최근 1년 안에 새로 온 사람이 없어요.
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
          note={`이미 열린 대회의 참가자가 대회 전 ${READINESS_WINDOW_DAYS / 7}주 동안 정기훈련·공식행사·공식대회에 몇 번 나왔는지예요. 회원 명단과 이름이 매칭된 참가자만 셉니다.`}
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

        {/* ⑥ 회원 유지 */}
        <Section title={`회원 유지 · ${year - 1}년 → ${year}년`} note="훈련에 한 번 이상 참석한 사람 기준이에요.">
          {!retention.hasPrev ? (
            <p className="text-sm text-ink-faint">{year - 1}년 기록이 없어 비교할 수 없어요.</p>
          ) : (
            <>
              <p className="text-sm text-ink">
                {year - 1}년에 나온 <b className={NUM}>{retention.prevCount}명</b> 중{" "}
                <b className={`text-accent ${NUM}`}>{retention.retained}명</b>이 {year}년에도 나왔어요 (
                <span className={NUM}>{fmt(retention.retentionRate * 100)}%</span>).
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 text-center">
                {[
                  ["계속 나온 사람", retention.retained],
                  ["새로 온 사람", retention.newcomers.length],
                  ["다시 온 사람", retention.returned.length],
                  ["안 나온 사람", retention.lost.length],
                ].map(([label, value]) => (
                  <div key={label} className="bg-paper rounded-sm px-2 py-2">
                    <b className={`block text-xl text-ink ${NUM}`}>{value}</b>
                    <span className="text-[11px] text-ink-faint">{label}</span>
                  </div>
                ))}
              </div>
              {retention.newcomers.length > 0 && (
                <p className="text-sm text-ink-soft mt-3">
                  <span className="text-ink-faint text-xs block mb-0.5">{year}년에 새로 온 사람 (참석 횟수)</span>
                  {retention.newcomers.map((r, i) => (
                    <span key={r.memberId}>
                      {i > 0 && ", "}
                      <MemberLink id={r.memberId} name={r.name} /> <span className={NUM}>{r.count}</span>
                    </span>
                  ))}
                </p>
              )}
              {retention.lost.length > 0 && (
                <p className="text-sm text-ink-soft mt-3">
                  <span className="text-ink-faint text-xs block mb-0.5">
                    {year - 1}년에 나왔지만 {year}년에 안 나온 사람 ({year - 1}년 참석 횟수)
                  </span>
                  {retention.lost.map((r, i) => (
                    <span key={r.memberId}>
                      {i > 0 && ", "}
                      <MemberLink id={r.memberId} name={r.name} /> <span className={NUM}>{r.prevCount}</span>
                      {!r.isActive && <span className="text-[10px] text-ink-faint"> 탈퇴</span>}
                    </span>
                  ))}
                </p>
              )}
            </>
          )}
        </Section>

        {/* ⑦ 연속 출석 */}
        <Section title={`연속 출석 TOP10 · ${year}년`} note={`빠지지 않고 이어서 나온 훈련일 수예요. ${year}년 훈련일은 ${summary.sessionDays}일.`}>
          {streakTop.length === 0 ? (
            <p className="text-sm text-ink-faint">참석 기록이 없어요.</p>
          ) : (
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-line-strong text-left">
                  <th className={TH}>이름</th>
                  <th className={`${TH} text-right`}>최장 연속</th>
                  <th className={`${TH} text-right`}>참석</th>
                  <th className={`${TH} text-right`}>참석률</th>
                </tr>
              </thead>
              <tbody>
                {streakTop.map((r) => (
                  <tr key={r.memberId} className="border-b border-line">
                    <td className="px-2 py-1.5">
                      <MemberLink id={r.memberId} name={r.name} />
                    </td>
                    <td className={`px-2 py-1.5 text-right text-ink font-medium ${NUM}`}>{r.longestStreak}일</td>
                    <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{r.attendance}회</td>
                    <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{fmt(r.attendanceRate * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        {/* ⑧ 장소별 참석 */}
        <Section title={`장소별 참석 · ${year}년`} note="훈련 설명에 적힌 장소 이름으로 묶었어요(해맞이 제외). 한 훈련에 장소가 둘이면 양쪽에 세고, 장소가 바뀐 날은 실제로 간 곳만 세요.">
          {places.length === 0 ? (
            <p className="text-sm text-ink-faint">장소를 알 수 있는 훈련이 없어요.</p>
          ) : (
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-line-strong text-left">
                  <th className={TH}>장소</th>
                  <th className={`${TH} text-right`}>횟수</th>
                  <th className={`${TH} text-right`}>평균 참석</th>
                  <th className={`${TH} text-right`}>최고</th>
                  <th className={`${TH} text-right`}>최저</th>
                  <th className={TH}>마지막</th>
                </tr>
              </thead>
              <tbody>
                {places.map((r) => (
                  <tr key={r.place} className="border-b border-line">
                    <td className="px-2 py-1.5 text-ink">{r.place}</td>
                    <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{r.sessions}회</td>
                    <td className={`px-2 py-1.5 text-right text-ink font-medium ${NUM}`}>{fmt(r.average, 1)}명</td>
                    <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{r.max}명</td>
                    <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{r.min}명</td>
                    <td className={`px-2 py-1.5 text-ink-faint ${NUM}`}>{r.last}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        {/* ⑨ 훈련담당별 */}
        <Section title={`훈련담당별 · ${year}년`} note="훈련 계획의 훈련담당 칸 기준이에요. 평균 참석은 이미 열린 훈련만 세요.">
          {leaders.length === 0 ? (
            <p className="text-sm text-ink-faint">{year}년 훈련에는 훈련담당이 입력돼 있지 않아요.</p>
          ) : (
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-line-strong text-left">
                  <th className={TH}>훈련담당</th>
                  <th className={`${TH} text-right`}>담당 횟수</th>
                  <th className={`${TH} text-right`}>열린 훈련</th>
                  <th className={`${TH} text-right`}>평균 참석</th>
                </tr>
              </thead>
              <tbody>
                {leaders.map((r) => (
                  <tr key={r.name} className="border-b border-line">
                    <td className="px-2 py-1.5 text-ink">{r.name}</td>
                    <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{r.planned}회</td>
                    <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{r.held}회</td>
                    <td className={`px-2 py-1.5 text-right text-ink font-medium ${NUM}`}>
                      {r.average === null ? "—" : `${fmt(r.average, 1)}명`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        {/* ⑩ 회원 등급별 */}
        <Section title={`회원 등급별 참석 · ${year}년`} note="지금 활동 중인 회원을 현재 등급으로 나눴어요.">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-line-strong text-left">
                <th className={TH}>등급</th>
                <th className={`${TH} text-right`}>회원</th>
                <th className={`${TH} text-right`}>한 번 이상 참석</th>
                <th className={`${TH} text-right`}>1인당 참석</th>
              </tr>
            </thead>
            <tbody>
              {statuses.map((r) => (
                <tr key={r.status} className="border-b border-line">
                  <td className="px-2 py-1.5 text-ink">{(MEMBERSHIP_STATUS_LABELS as Record<string, string>)[r.status] ?? r.status}</td>
                  <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{r.members}명</td>
                  <td className={`px-2 py-1.5 text-right text-ink-soft ${NUM}`}>{r.attended}명</td>
                  <td className={`px-2 py-1.5 text-right text-ink font-medium ${NUM}`}>{fmt(r.perMember, 1)}회</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        {/* ⑪ 대회 동반 참가 */}
        <Section
          title={`같이 자주 나간 사람 · ${year}년`}
          note={`이미 열린 대회 ${together.eventCount}개(코스 ${together.courseCount}개) 기준이에요. 코스가 달라도 같은 대회면 같이 나간 것으로 세요.`}
        >
          {together.pairs.length === 0 ? (
            <p className="text-sm text-ink-faint">두 번 이상 같이 나간 사람이 없어요.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {together.pairs.map((r) => (
                <li key={`${r.a}|${r.b}`} className="flex items-center justify-between text-sm border-b border-line py-1.5 px-2">
                  <span className="text-ink">
                    {r.a} · {r.b}
                  </span>
                  <span className={`text-ink font-medium ${NUM}`}>{r.count}개 대회</span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        {/* ⑫ 대회 신청·취소 */}
        <Section title={`대회 신청·취소 · ${year}년 대회`} note="대회 계획에서 참가·참가 취소 버튼을 누른 횟수예요 (2026년 9월부터 기록).">
          <p className="text-sm text-ink">
            참가 <b className={NUM}>{changes.joins}회</b> · 취소 <b className={NUM}>{changes.leaves}회</b>
          </p>
          {changes.races.length > 0 && (
            <ul className="flex flex-col gap-1 mt-2">
              {changes.races.map((r) => (
                <li key={`${r.date}|${r.raceName}`} className="flex items-center justify-between gap-3 text-sm border-b border-line py-1.5 px-2">
                  <span className="text-ink min-w-0">
                    {r.raceName} <span className={`text-xs text-ink-faint ${NUM}`}>{r.date}</span>
                  </span>
                  <span className={`text-ink-soft shrink-0 ${NUM}`}>
                    참가 {r.joins} · 취소 {r.leaves}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <footer className="text-center text-xs text-ink-faint font-mono-brand pt-4 pb-8">세종철인 훈련허브 · 분석</footer>
      </div>
    </div>
  );
}
