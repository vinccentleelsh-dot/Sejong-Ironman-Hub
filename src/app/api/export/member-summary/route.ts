import { NextResponse } from "next/server";
import { isAdmin, isSejongAuthed } from "@/lib/auth";
import { getMemberYearSummary } from "@/lib/analytics-extra";
import { MEMBERSHIP_STATUS_LABELS } from "@/lib/constants";
import { toCsv } from "@/lib/csv";
import { nowKst } from "@/lib/now";

export const dynamic = "force-dynamic";

// 회원별 연간 요약표 CSV — 분석 화면의 표와 같은 내용
export async function GET(req: Request) {
  if (!(await isSejongAuthed()) && !(await isAdmin())) {
    return NextResponse.json({ error: "세종철인 인증 또는 운영자 권한이 필요합니다." }, { status: 401 });
  }
  const year = Number(new URL(req.url).searchParams.get("year")) || nowKst().getUTCFullYear();
  const { rows } = await getMemberYearSummary(year);
  const csv = toCsv(
    ["이름", "등급", "세철포인트", "포인트 순위", "참석 횟수", "정기훈련 횟수", "참석률(%)", "최장 연속 출석", "훈련 거리(km)", "대회 횟수", "대회 거리(km)", "첫 참석", "마지막 참석"],
    rows.map((r) => [
      r.name,
      r.isActive ? (MEMBERSHIP_STATUS_LABELS as Record<string, string>)[r.status] ?? r.status : "탈퇴회원",
      r.points,
      r.pointsRank ?? "",
      r.attendance,
      r.regularCount,
      Math.round(r.attendanceRate * 100),
      r.longestStreak,
      r.trainingKm,
      r.raceCount,
      r.raceKm,
      r.firstAttended ?? "",
      r.lastAttended ?? "",
    ])
  );
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="sejong-member-summary-${year}.csv"`,
    },
  });
}
