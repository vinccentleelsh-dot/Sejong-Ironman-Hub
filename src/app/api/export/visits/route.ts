import { NextResponse } from "next/server";
import { isSuperAdmin } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { getVisitBreakdown } from "@/lib/visit-stats";

export const dynamic = "force-dynamic";

// 방문 통계 CSV — 날짜별 방문, 이어서 화면별 방문
export async function GET() {
  if (!(await isSuperAdmin())) {
    return NextResponse.json({ error: "최고 관리자 권한이 필요합니다." }, { status: 401 });
  }
  const b = await getVisitBreakdown();
  const csv = toCsv(
    ["구분", "날짜 또는 화면", "조회 수", "방문자 수"],
    [...b.days.map((d) => ["날짜별", d.date, d.views, d.visitors]), ...b.paths.map((p) => ["화면별", p.path, p.views, p.visitors])]
  );
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="sejong-visits.csv"',
    },
  });
}
