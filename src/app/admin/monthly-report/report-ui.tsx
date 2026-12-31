// 월간·연간 리포트가 같이 쓰는 화면 조각
import { RACE_CATEGORY_COLOR } from "@/lib/competitions-shared";

export const CARD = "bg-paper-raised border border-line rounded-sm shadow-[0_1px_2px_rgba(20,34,32,.06),0_8px_24px_-12px_rgba(20,34,32,.12)] p-6 print:break-after-page";

export function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 bg-accent text-accent-ink text-xs font-bold rounded-full px-3 py-1 mb-3">
      {children}
    </span>
  );
}

export function CategoryTag({ category }: { category: string }) {
  const c = RACE_CATEGORY_COLOR[category] ?? { text: "var(--ink-soft)", bg: "var(--line)" };
  return (
    <span
      className="inline-block text-[11px] font-medium px-1.5 py-0.5 rounded-sm whitespace-nowrap"
      style={{ color: c.text, backgroundColor: c.bg }}
    >
      {category}
    </span>
  );
}

export function StatTile({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="bg-paper rounded-sm px-3 py-3 text-center">
      <b className="block font-display text-2xl text-ink [font-variant-numeric:tabular-nums]">
        {value}
        {unit ? <span className="text-sm text-ink-soft ml-0.5">{unit}</span> : null}
      </b>
    </div>
  );
}

export const RANK_MEDAL: Record<number, string> = { 1: "🥇", 2: "🥈", 3: "🥉" };
