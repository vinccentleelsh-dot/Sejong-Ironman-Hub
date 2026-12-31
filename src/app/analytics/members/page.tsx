import Link from "next/link";
import { redirect } from "next/navigation";
import { isSejongAuthed } from "@/lib/auth";
import { listAvailableYears } from "@/lib/archive";
import { getMemberYearSummary } from "@/lib/analytics-extra";
import { MEMBERSHIP_STATUS_LABELS, STAT_LABEL } from "@/lib/constants";
import { nowKst } from "@/lib/now";

export const dynamic = "force-dynamic";

const TH = "px-2 py-1.5 font-mono-brand text-[10.5px] uppercase text-ink-faint whitespace-nowrap";
const TD = "px-2 py-1.5 whitespace-nowrap font-mono-brand [font-variant-numeric:tabular-nums]";

export default async function MemberSummaryPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  if (!(await isSejongAuthed())) redirect("/competitions/login?redirectTo=/analytics/members");

  const today = nowKst();
  const thisYear = today.getUTCFullYear();
  const years = (await listAvailableYears()).filter((y) => y <= thisYear);
  const requested = Number((await searchParams).year);
  const year = years.includes(requested) ? requested : years.includes(thisYear) ? thisYear : (years[0] ?? thisYear);
  const { rows, sessionDays } = await getMemberYearSummary(year, today);

  return (
    <div className="min-h-screen">
      <div className="max-w-5xl mx-auto px-4 py-8 flex flex-col gap-5">
        <header className="flex items-center justify-between border-b-2 border-ink pb-4 flex-wrap gap-3">
          <div>
            <p className="font-mono-brand text-[11px] tracking-wide uppercase text-accent mb-1">
              <Link href="/analytics" className="hover:underline">
                분석
              </Link>
            </p>
            <h1 className="font-display text-2xl text-ink">{year}년 회원별 요약</h1>
            <p className="text-sm text-ink-soft mt-1">
              참석은 {STAT_LABEL} 기준, 훈련일 {sessionDays}일. 세철포인트 순으로 정렬했어요.
            </p>
          </div>
          <a
            href={`/api/export/member-summary?year=${year}`}
            className="bg-accent text-accent-ink text-sm font-medium rounded-sm px-4 py-2 hover:opacity-90"
          >
            엑셀용 파일 받기 (CSV)
          </a>
        </header>

        <nav className="flex gap-2 flex-wrap text-sm">
          {years.map((y) => (
            <Link
              key={y}
              href={`/analytics/members?year=${y}`}
              className={`px-3 py-1 rounded-sm border ${y === year ? "bg-ink text-paper border-ink" : "border-line text-ink-soft hover:border-ink"}`}
            >
              {y}년
            </Link>
          ))}
        </nav>

        <div className="overflow-x-auto bg-paper-raised border border-line rounded-sm">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-line-strong text-left">
                <th className={TH}>순위</th>
                <th className={TH}>이름</th>
                <th className={TH}>등급</th>
                <th className={`${TH} text-right`}>포인트</th>
                <th className={`${TH} text-right`}>참석</th>
                <th className={`${TH} text-right`}>정기훈련</th>
                <th className={`${TH} text-right`}>참석률</th>
                <th className={`${TH} text-right`}>최장 연속</th>
                <th className={`${TH} text-right`}>훈련 km</th>
                <th className={`${TH} text-right`}>대회</th>
                <th className={`${TH} text-right`}>대회 km</th>
                <th className={TH}>마지막 참석</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.memberId} className="border-b border-line">
                  <td className={`${TD} text-ink-faint`}>{r.pointsRank ?? "—"}</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    <Link href={`/members/${r.memberId}`} className="text-ink font-medium hover:text-accent hover:underline">
                      {r.name}
                    </Link>
                  </td>
                  <td className="px-2 py-1.5 whitespace-nowrap text-xs text-ink-soft">
                    {r.isActive ? (MEMBERSHIP_STATUS_LABELS as Record<string, string>)[r.status] : "탈퇴회원"}
                  </td>
                  <td className={`${TD} text-right text-accent font-bold`}>{r.points}</td>
                  <td className={`${TD} text-right`}>{r.attendance}</td>
                  <td className={`${TD} text-right text-ink-soft`}>{r.regularCount}</td>
                  <td className={`${TD} text-right text-ink-soft`}>{Math.round(r.attendanceRate * 100)}%</td>
                  <td className={`${TD} text-right text-ink-soft`}>{r.longestStreak}</td>
                  <td className={`${TD} text-right text-ink-soft`}>{r.trainingKm.toLocaleString("ko-KR")}</td>
                  <td className={`${TD} text-right`}>{r.raceCount}</td>
                  <td className={`${TD} text-right text-ink-soft`}>{r.raceKm.toLocaleString("ko-KR")}</td>
                  <td className={`${TD} text-ink-faint`}>{r.lastAttended ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-ink-faint">
          최장 연속은 빠지지 않고 이어서 나온 훈련일 수예요. 훈련 km는 참석한 훈련의 계획 거리 합계, 대회는 코스 기준 횟수예요.
        </p>
      </div>
    </div>
  );
}
