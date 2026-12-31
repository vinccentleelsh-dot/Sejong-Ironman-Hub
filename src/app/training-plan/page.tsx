import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { isAdmin, isSejongAuthed } from "@/lib/auth";
import { logoutAction } from "@/app/admin/actions";
import { nowKst } from "@/lib/now";
import SessionsTable from "./SessionsTable";
import MemberManagement from "./MemberManagement";

export const dynamic = "force-dynamic";

export default async function TrainingPlanPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  // 열람 자체를 세종철인 인증으로 막는다 (개인정보 보호 — 2026.09 결정). 수정 권한은
  // 별개로 운영자 인증(isAdmin)이 여전히 필요 — 두 인증은 독립적.
  if (!(await isSejongAuthed())) redirect("/competitions/login?redirectTo=/training-plan");

  const admin = await isAdmin();

  const [sessions, members] = await Promise.all([
    prisma.trainingSession.findMany({
      orderBy: { date: "asc" },
      include: { attendances: { include: { member: true } } },
    }),
    prisma.member.findMany({
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
      include: { attendances: { select: { points: true } } },
    }),
  ]);

  // 연도 탭 — 2025년 훈련계획을 업로드하면서 한 테이블에 다 섞여 보이던 문제를 해결 (2026.09
  // 결정). 존재하는 연도만 탭으로 보여주고, 기본값은 "올해"(없으면 있는 연도 중 최신)로 고정
  // — 예전에 "2026년 훈련계획" 하나만 있던 화면 그대로를 기본으로 유지하기 위함.
  const years = Array.from(new Set(sessions.map((s) => s.date.getUTCFullYear()))).sort((a, b) => b - a);
  const currentYear = nowKst().getUTCFullYear();
  const params = await searchParams;
  const requestedYear = params.year ? Number(params.year) : null;
  const selectedYear = requestedYear && years.includes(requestedYear) ? requestedYear : years.includes(currentYear) ? currentYear : (years[0] ?? currentYear);

  const sessionRows = sessions
    .filter((s) => s.date.getUTCFullYear() === selectedYear)
    .map((s) => ({
    id: s.id,
    date: s.date.toISOString().slice(0, 10),
    category: s.category,
    title: s.title,
    description: s.description,
    leaderName: s.leaderName,
    supportName: s.supportName,
    disciplines: s.disciplines,
    swimKm: s.swimKm,
    bikeKm: s.bikeKm,
    runKm: s.runKm,
    attendees: s.attendances
      .map((a) => ({ memberId: a.memberId, name: a.member.name, points: a.points }))
      .sort((a, b) => a.name.localeCompare(b.name, "ko")),
  }));

  const memberRows = members.map((m) => ({
    id: m.id,
    name: m.name,
    isActive: m.isActive,
    membershipStatus: m.membershipStatus,
    totalPoints: m.attendances.reduce((sum, a) => sum + a.points, 0),
  }));

  return (
    <div className="min-h-screen">
      <div className="max-w-4xl mx-auto px-4 py-8 flex flex-col gap-5">
        <header className="flex items-center justify-between border-b-2 border-ink pb-4">
          <div>
            <p className="font-mono-brand text-[11px] tracking-wide uppercase text-accent mb-1">
              <Link href="/" className="hover:underline">
                세종철인 훈련허브
              </Link>
            </p>
            <h1 className="font-display text-2xl text-ink">{selectedYear}년 훈련계획</h1>
            <p className="text-sm text-ink-soft mt-1">
              {admin ? "운영자 모드 — 세션 수정/추가, 회원 관리가 가능합니다." : "읽기 전용 — 운영자만 수정할 수 있습니다."}
            </p>
          </div>
          {admin ? (
            <div className="flex items-center gap-4">
              <Link
                href="/training-plan/import"
                className="text-sm font-medium text-accent border border-accent/40 rounded-sm px-3 py-1.5 hover:bg-accent-soft"
              >
                연도별 계획 업로드
              </Link>
              <Link
                href="/admin/export"
                className="text-sm font-medium text-accent border border-accent/40 rounded-sm px-3 py-1.5 hover:bg-accent-soft"
              >
                데이터 백업
              </Link>
              <Link
                href="/admin/monthly-report"
                className="text-sm font-medium text-accent border border-accent/40 rounded-sm px-3 py-1.5 hover:bg-accent-soft"
              >
                📰 월간·연간 리포트
              </Link>
              <Link
                href="/admin/settings"
                className="text-sm font-medium text-accent border border-accent/40 rounded-sm px-3 py-1.5 hover:bg-accent-soft"
              >
                관리자 페이지
              </Link>
              <form action={logoutAction}>
                <input type="hidden" name="redirectTo" value="/training-plan" />
                <button type="submit" className="text-sm text-ink-faint hover:text-ink-soft underline">
                  로그아웃
                </button>
              </form>
            </div>
          ) : (
            <Link
              href="/admin/login?redirectTo=/training-plan"
              className="text-sm font-medium text-accent border border-accent/40 rounded-sm px-3 py-1.5 hover:bg-accent-soft"
            >
              운영자 로그인
            </Link>
          )}
        </header>

        {years.length > 1 && (
          <div className="flex gap-2">
            {years.map((y) => (
              <Link
                key={y}
                href={`/training-plan?year=${y}`}
                className={`text-sm font-medium px-3 py-1.5 rounded-sm border ${
                  y === selectedYear
                    ? "bg-accent text-accent-ink border-accent"
                    : "border-line text-ink-soft hover:bg-paper-raised"
                }`}
              >
                {y}년
              </Link>
            ))}
          </div>
        )}

        <SessionsTable sessions={sessionRows} members={memberRows} isAdmin={admin} />
        <MemberManagement members={memberRows} isAdmin={admin} />

        <footer className="text-center text-xs text-ink-faint font-mono-brand pt-4 pb-8">
          <Link href="/" className="hover:underline">
            ← 대시보드로 돌아가기
          </Link>
        </footer>
      </div>
    </div>
  );
}
