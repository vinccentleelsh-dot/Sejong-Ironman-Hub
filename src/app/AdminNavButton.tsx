"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { logoutAction } from "@/app/admin/actions";

// 상단 바 오른쪽의 운영자 로그인/로그아웃 — 로그인(로그아웃) 후에는 보던 화면으로 돌아온다.
export default function AdminNavButton({ isAdmin }: { isAdmin: boolean }) {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const here = query ? `${pathname}?${query}` : pathname;
  const className = "text-xs font-medium whitespace-nowrap shrink-0";

  // 로그인 화면 자체에서는 버튼이 필요 없다
  if (pathname === "/admin/login") return null;

  if (!isAdmin) {
    return (
      <Link href={`/admin/login?redirectTo=${encodeURIComponent(here)}`} className={`${className} text-accent hover:underline`}>
        운영자 로그인
      </Link>
    );
  }

  return (
    <form action={logoutAction} className="shrink-0">
      {/* 운영자 전용 화면에서 로그아웃하면 다시 로그인 창이 뜨므로 첫 화면으로 보낸다 */}
      <input type="hidden" name="redirectTo" value={pathname.startsWith("/admin") ? "/" : here} />
      <button type="submit" className={`${className} text-ink-faint hover:text-ink-soft underline`}>
        운영자 로그아웃
      </button>
    </form>
  );
}
