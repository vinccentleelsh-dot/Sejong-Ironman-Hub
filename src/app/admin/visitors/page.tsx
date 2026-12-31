import Link from "next/link";
import { redirect } from "next/navigation";
import { isSuperAdmin } from "@/lib/auth";
import { getVisitStats, getVisitBreakdown } from "@/lib/visit-stats";
import VisitTrendChart from "./VisitTrendChart";

export const dynamic = "force-dynamic";

const CARD = "bg-paper-raised border border-line rounded-sm shadow-[0_1px_2px_rgba(20,34,32,.06),0_8px_24px_-12px_rgba(20,34,32,.12)] p-4";

function StatTile({ label, value, unit }: { label: string; value: number; unit: string }) {
  return (
    <div className="flex-1 min-w-[130px] bg-paper-raised border border-line rounded-sm px-4 py-3 shadow-[0_1px_2px_rgba(20,34,32,.06),0_8px_24px_-12px_rgba(20,34,32,.12)]">
      <p className="font-mono-brand text-[10.5px] tracking-wide uppercase text-ink-faint mb-1.5">{label}</p>
      <p className="font-display text-2xl leading-none text-ink [font-variant-numeric:tabular-nums]">
        {value.toLocaleString("ko-KR")}
        <span className="text-sm font-body text-ink-soft ml-1">{unit}</span>
      </p>
    </div>
  );
}

export default async function AdminVisitorsPage() {
  if (!(await isSuperAdmin())) redirect("/admin/super-login?redirectTo=/admin/visitors");

  const stats = await getVisitStats();
  const breakdown = await getVisitBreakdown();
  const hourMax = Math.max(1, ...breakdown.hours.map((h) => h.views));

  return (
    <div className="min-h-screen">
      <div className="max-w-2xl mx-auto px-4 py-8 flex flex-col gap-5">
        <header className="flex items-center justify-between border-b-2 border-ink pb-4">
          <div>
            <p className="font-mono-brand text-[11px] tracking-wide uppercase text-accent mb-1">
              <Link href="/admin/settings" className="hover:underline">
                관리자 페이지
              </Link>
            </p>
            <h1 className="font-display text-2xl text-ink">📊 방문자 통계</h1>
            <p className="text-sm text-ink-soft mt-1">
              쿠키 기반 익명 방문자 수예요 — 이름·회원 정보와 연결되지 않아요.
            </p>
          </div>
          <Link href="/admin/settings" className="text-sm font-medium text-accent hover:underline">
            ← 관리자 페이지
          </Link>
        </header>

        <div className="flex gap-2.5 flex-wrap">
          <StatTile label="오늘 방문자" value={stats.todayVisitors} unit="명" />
          <StatTile label="오늘 조회수" value={stats.todayViews} unit="회" />
          <StatTile label="누적 방문자" value={stats.totalVisitors} unit="명" />
          <StatTile label="누적 조회수" value={stats.totalViews} unit="회" />
        </div>

        <div className={CARD}>
          <p className="font-mono-brand text-[10.5px] tracking-wide uppercase text-accent mb-2">일별 추이 · 최근 30일</p>
          <VisitTrendChart data={stats.daily.map((d) => ({ label: d.date.slice(5), visitors: d.visitors, views: d.views }))} />
        </div>

        <div className={CARD}>
          <p className="font-mono-brand text-[10.5px] tracking-wide uppercase text-accent mb-2">주별 추이 · 최근 12주</p>
          <VisitTrendChart data={stats.weekly} />
        </div>

        <div className={CARD}>
          <p className="font-mono-brand text-[10.5px] tracking-wide uppercase text-accent mb-2">월별 추이 · 최근 12개월</p>
          <VisitTrendChart data={stats.monthly} />
        </div>

        <p className="text-xs text-ink-faint">
          그래프의 점에 마우스를 올리면(모바일은 탭) 방문자·조회수가 함께 표시돼요. 방문자 수는
          같은 기간 안에 같은 사람이 여러 번 와도 1명으로 세는 "순 방문자"예요.
        </p>

        <div className={CARD}>
          <p className="font-mono-brand text-[10.5px] tracking-wide uppercase text-accent">화면별 방문</p>
          <p className="text-xs text-ink-faint mt-1 mb-3">{breakdown.since ?? "—"}부터 전체 기간이에요.</p>
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-line-strong text-left text-[10.5px] text-ink-faint font-mono-brand uppercase">
                <th className="px-2 py-1.5">화면</th>
                <th className="px-2 py-1.5 text-right">조회</th>
                <th className="px-2 py-1.5 text-right">방문자</th>
              </tr>
            </thead>
            <tbody>
              {breakdown.paths.slice(0, 20).map((r) => (
                <tr key={r.path} className="border-b border-line">
                  <td className="px-2 py-1.5 text-ink font-mono-brand text-xs break-all">{r.path}</td>
                  <td className="px-2 py-1.5 text-right font-mono-brand [font-variant-numeric:tabular-nums]">{r.views}</td>
                  <td className="px-2 py-1.5 text-right text-ink-soft font-mono-brand [font-variant-numeric:tabular-nums]">{r.visitors}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className={CARD}>
          <p className="font-mono-brand text-[10.5px] tracking-wide uppercase text-accent">시간대별 조회 (한국 시간)</p>
          <svg viewBox="0 0 600 150" className="w-full h-36 mt-3" role="img" aria-label="시간대별 조회 수">
            {breakdown.hours.map((h) => {
              const barH = (h.views / hourMax) * 104;
              return (
                <g key={h.hour}>
                  <rect x={6 + h.hour * 24.5} y={124 - barH} width={20} height={barH} rx={3} fill={h.views === hourMax ? "var(--gold)" : "var(--accent)"}>
                    <title>{`${h.hour}시: ${h.views}회`}</title>
                  </rect>
                  {h.views === hourMax && (
                    <text x={16 + h.hour * 24.5} y={118 - barH} fontSize="11" fontWeight={700} fill="var(--ink)" textAnchor="middle">
                      {h.views}
                    </text>
                  )}
                  {h.hour % 3 === 0 && (
                    <text x={16 + h.hour * 24.5} y={142} fontSize="10.5" fill="var(--ink-faint)" textAnchor="middle" fontFamily="var(--font-mono)">
                      {h.hour}시
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        <a href="/api/export/visits" className="text-sm font-medium text-accent hover:underline">
          방문 통계 파일 받기 (CSV)
        </a>

        <footer className="text-center text-xs text-ink-faint font-mono-brand pt-4 pb-8">
          <Link href="/admin/settings" className="hover:underline">
            ← 관리자 페이지로 돌아가기
          </Link>
        </footer>
      </div>
    </div>
  );
}
