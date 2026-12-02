import Link from "next/link";
import { redirect } from "next/navigation";
import { isSejongAuthed } from "@/lib/auth";
import { getAttendanceRanking, getRankingOptions } from "@/lib/competitions-ranking";
import { RACE_CATEGORY_COLOR } from "@/lib/competitions-shared";
import { nowKst } from "@/lib/now";

export const dynamic = "force-dynamic";

const TRIATHLON = "철인3종";

const chipClass = (active: boolean) =>
  `text-sm font-medium px-3 py-1.5 rounded-sm border whitespace-nowrap ${
    active ? "bg-accent text-accent-ink border-accent" : "border-line text-ink-soft hover:bg-paper-raised"
  }`;

export default async function CompetitionRankingPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; year?: string; all3?: string }>;
}) {
  // 대회기록(/competitions)과 같은 "세종철인 인증" 수준 — 비로그인이면 로그인 화면으로 보낸다.
  if (!(await isSejongAuthed())) redirect("/competitions/login?redirectTo=/competitions/ranking");

  const params = await searchParams;
  const { categories, years } = await getRankingOptions();
  const currentYear = nowKst().getUTCFullYear();

  const category = params.category && categories.includes(params.category) ? params.category : null;
  // year=all → 전체 기간. 없거나 잘못된 값이면 올해(올해 대회가 없으면 가장 최근 연도).
  const year: number | null =
    params.year === "all"
      ? null
      : params.year && years.includes(Number(params.year))
        ? Number(params.year)
        : years.includes(currentYear)
          ? currentYear
          : (years[0] ?? null);
  const allThreeOnly = category === TRIATHLON && params.all3 === "1";

  const href = (next: { category?: string | null; year?: number | null; all3?: boolean }) => {
    const c = next.category === undefined ? category : next.category;
    const y = next.year === undefined ? year : next.year;
    const a = next.all3 === undefined ? allThreeOnly : next.all3;
    const q = new URLSearchParams();
    if (c) q.set("category", c);
    q.set("year", y === null ? "all" : String(y));
    if (a && c === TRIATHLON) q.set("all3", "1");
    return `/competitions/ranking?${q.toString()}`;
  };

  const { rows, raceCount } = await getAttendanceRanking({ category, allThreeOnly, year });
  const title = `${year === null ? "전체 기간" : `${year}년`} ${category ?? "전체 종목"} 참가 순위`;

  return (
    <div className="min-h-screen">
      <div className="max-w-2xl mx-auto px-4 py-8 flex flex-col gap-5">
        <header className="flex items-start justify-between gap-3 border-b-2 border-ink pb-4">
          <div className="min-w-0">
            <p className="font-mono-brand text-[11px] tracking-wide uppercase text-accent mb-1">
              <Link href="/" className="hover:underline">
                세종철인 훈련허브
              </Link>
            </p>
            <h1 className="font-display text-2xl text-ink">대회 참가 순위</h1>
            <p className="text-sm text-ink-soft mt-1">누가 대회에 가장 많이 나갔는지, 종목과 기간으로 골라 볼 수 있어요.</p>
          </div>
          <Link href="/competitions" className="text-sm font-medium text-accent hover:underline whitespace-nowrap">
            ← 대회 계획
          </Link>
        </header>

        <section className="flex flex-col gap-3" aria-label="필터">
          <div className="flex flex-col gap-1.5">
            <p className="font-mono-brand text-[10.5px] uppercase text-ink-faint">종목</p>
            <div className="flex flex-wrap gap-2">
              <Link href={href({ category: null, all3: false })} className={chipClass(category === null)}>
                전체
              </Link>
              {categories.map((c) => (
                <Link key={c} href={href({ category: c, all3: false })} className={chipClass(category === c)}>
                  {c}
                </Link>
              ))}
            </div>
            {category === TRIATHLON && (
              <div className="flex flex-col gap-1 mt-1">
                <Link
                  href={href({ all3: !allThreeOnly })}
                  className={`${chipClass(allThreeOnly)} self-start`}
                  aria-pressed={allThreeOnly}
                >
                  {allThreeOnly ? "✓ " : ""}수영·자전거·달리기 모두 하는 대회만
                </Link>
                <p className="text-xs text-ink-faint">아쿠아슬론·듀애슬론(수영 없음)·어린이 대회를 빼고 싶을 때 켜세요.</p>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <p className="font-mono-brand text-[10.5px] uppercase text-ink-faint">기간</p>
            <div className="flex flex-wrap gap-2">
              {years.map((y) => (
                <Link key={y} href={href({ year: y })} className={chipClass(y === year)}>
                  {y}년
                </Link>
              ))}
              <Link href={href({ year: null })} className={chipClass(year === null)}>
                전체 기간
              </Link>
            </div>
          </div>
        </section>

        <div className="bg-paper-raised border border-line rounded-sm shadow-[0_1px_2px_rgba(20,34,32,.06),0_8px_24px_-12px_rgba(20,34,32,.12)] p-4">
          <div className="flex items-baseline justify-between gap-2 mb-2">
            <h2 className="font-display text-base text-ink">{title}</h2>
            <p className="text-xs text-ink-faint whitespace-nowrap">
              대회 {raceCount}개 · {rows.length}명
            </p>
          </div>

          {rows.length === 0 ? (
            <p className="text-sm text-ink-faint py-4 text-center">조건에 맞는 참가 기록이 없습니다.</p>
          ) : (
            <ol className="flex flex-col">
              {rows.map((r) => (
                <li key={r.name} className="border-b border-line last:border-b-0">
                  <details className="group">
                    <summary className="flex items-center gap-3 px-1 py-2.5 cursor-pointer list-none [&::-webkit-details-marker]:hidden hover:bg-paper">
                      <span className="w-8 shrink-0 font-mono-brand text-ink-faint [font-variant-numeric:tabular-nums]">
                        {r.rank}
                      </span>
                      <span className="flex-1 min-w-0 text-ink font-medium break-keep">{r.name}</span>
                      <span className="font-mono-brand text-ink font-medium [font-variant-numeric:tabular-nums]">
                        {r.count}번
                      </span>
                      <span aria-hidden className="text-ink-faint text-xs transition-transform group-open:rotate-180">
                        ▾
                      </span>
                    </summary>
                    <ul className="pl-9 pr-1 pb-3 flex flex-col gap-1.5">
                      {r.races.map((race) => {
                        const color = RACE_CATEGORY_COLOR[race.category];
                        return (
                          <li key={race.id} className="text-sm text-ink-soft flex flex-wrap items-baseline gap-x-2">
                            <span className="font-mono-brand text-[11px] text-ink-faint [font-variant-numeric:tabular-nums]">
                              {race.date.slice(2).replace(/-/g, ".")}
                            </span>
                            <span className="text-ink break-keep">{race.raceName}</span>
                            {race.courseDetail && <span className="text-ink-faint break-keep">{race.courseDetail}</span>}
                            {category === null && color && (
                              <span
                                className="text-[10.5px] px-1.5 py-0.5 rounded-sm"
                                style={{ color: color.text, background: color.bg }}
                              >
                                {race.category}
                              </span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                </li>
              ))}
            </ol>
          )}
        </div>

        <p className="text-xs text-ink-faint">허브에 입력된 참가자 명단 기준 · 아직 열리지 않은 대회는 제외</p>

        <footer className="text-center text-xs text-ink-faint font-mono-brand pt-4 pb-8">
          <Link href="/competitions" className="hover:underline">
            ← 대회 캘린더로 돌아가기
          </Link>
        </footer>
      </div>
    </div>
  );
}
