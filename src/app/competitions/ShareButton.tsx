"use client";

import { useState } from "react";
import { buildShareText, type CompetitionRaceRow } from "@/lib/competitions-shared";

// 카톡에 붙여넣을 접수 현황 글을 클립보드에 복사한다. 복사가 막힌 브라우저(카톡 안에서 연 화면 등)에서는
// 글을 화면에 펼쳐서 직접 복사할 수 있게 한다.
export default function ShareButton({ races, year }: { races: CompetitionRaceRow[]; year: number }) {
  const [copied, setCopied] = useState(false);
  const [manualText, setManualText] = useState<string | null>(null);

  async function copy() {
    const text = buildShareText(races, year);
    try {
      await navigator.clipboard.writeText(text);
      setManualText(null);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch (e) {
      console.error("클립보드 복사 실패", e);
      setManualText(text);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={copy}
        className="text-sm font-medium text-accent border border-accent/40 rounded-sm px-3 py-1 hover:bg-accent-soft"
      >
        {copied ? "복사됐어요! 카톡에 붙여넣기" : "카톡 공유용 복사"}
      </button>
      {manualText !== null && (
        <div className="basis-full flex flex-col gap-1">
          <p className="text-xs text-accent">
            자동 복사가 안 됐어요. 아래 글을 길게 눌러 전체 선택한 뒤 복사해주세요.
          </p>
          <textarea
            readOnly
            value={manualText}
            rows={12}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full border border-line rounded-sm p-2 bg-paper text-sm"
          />
          <button type="button" onClick={() => setManualText(null)} className="self-end text-xs text-ink-faint underline">
            닫기
          </button>
        </div>
      )}
    </>
  );
}
