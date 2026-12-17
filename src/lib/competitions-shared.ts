// 클라이언트 컴포넌트에서도 안전하게 쓸 수 있는 타입/상수만 모아둔 파일 —
// prisma(@/lib/db)를 import하지 않는다. 서버 전용 조회 로직은 @/lib/competitions 참고.
// ("use client" 파일이 서버 전용 모듈을 import하면 그 모듈 그래프 전체가 브라우저 번들에
// 끌려들어가 better-sqlite3의 `fs` 등 Node 내장 모듈 때문에 빌드가 깨진다.)

export type ParticipantMatch = { name: string; memberId: string | null };

export type CompetitionRaceRow = {
  id: string;
  dateLabel: string;
  startDate: string; // ISO yyyy-mm-dd
  year: number; // startDate에서 파생
  month: number; // 1-12, startDate에서 파생
  registrationDateLabel: string | null; // 접수일정 원문 표기 (선택 입력)
  registrationDate: string | null; // ISO yyyy-mm-dd — 정렬·"이번달 접수" 필터용
  category: string;
  raceName: string;
  websiteUrl: string | null; // 대회 홈페이지 URL (선택)
  courseDetail: string | null;
  swimKm: number | null;
  bikeKm: number | null;
  runKm: number | null;
  totalKmDisplay: string | null;
  elevationGainM: number | null;
  participantsRaw: string | null;
  participants: ParticipantMatch[];
  isPending: boolean; // 참가자 미정 ("(참가자 입력 예정)" 등)
};

// 원본 엑셀 SUM 수식이 남긴 부동소수점 잔여값("160.90000000000001") 정리용 —
// 순수 숫자 표기일 때만 짧은 형태로 다시 포맷하고, "1.5(수영)+스카이런 2,917계단"처럼
// 설명 텍스트가 섞인 값은 원문 그대로 둔다.
export function formatTotalKm(display: string | null): string | null {
  if (!display) return display;
  const trimmed = display.trim();
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return String(n);
  }
  return display;
}

export const RACE_CATEGORIES = ["철인3종", "트레일러닝", "마라톤", "그란폰도", "수영"] as const;

export const RACE_CATEGORY_COLOR: Record<string, { text: string; bg: string }> = {
  철인3종: { text: "var(--accent)", bg: "var(--accent-soft)" },
  마라톤: { text: "var(--gold)", bg: "var(--gold-soft)" },
  트레일러닝: { text: "var(--cat-trail)", bg: "var(--cat-trail-soft)" },
  그란폰도: { text: "var(--cat-granfondo)", bg: "var(--cat-granfondo-soft)" },
  수영: { text: "var(--cat-swim)", bg: "var(--cat-swim-soft)" },
};

// 참가자 원문 → 이름 목록 (참가 순위용). 원칙은 쉼표 구분이지만 실제 데이터에는 띄어쓰기로만
// 구분된 행도 있어서(예: "김승현 이성현 정현장") 쉼표와 공백 둘 다로 나눈다.
// "(참가자 입력 예정)" 같은 자리표시 문구와 "미정" 토큰은 건너뛰고, 한 행에서 같은 이름은
// 한 번만 센다(대소문자 무시). "김민수a"/"김민수b"처럼 동명이인 표기는 그대로 별개 이름이다.
// ※ "미정"은 '김미정' 같은 실제 이름에도 들어가므로 문자열 포함이 아니라 토큰 일치로 거른다.
export function splitParticipantNames(raw: string | null): string[] {
  if (!raw || raw.trim() === "") return [];
  if (/입력\s*예정/.test(raw)) return [];
  const seen = new Set<string>();
  const names: string[] = [];
  for (const token of raw.split(/[,\s]+/)) {
    const name = token.trim();
    if (!name || name === "미정") continue;
    if (/^\(.*\)$/.test(name)) continue; // "(미정)" 같은 괄호 표기
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

export type RankingRaceItem = { id: string; date: string; raceName: string; courseDetail: string | null; category: string };
export type RankingRow = { rank: number; name: string; count: number; races: RankingRaceItem[] };

// 카톡 공유용 글 — 날짜순, 월별로 묶어서 "4.10 대회명 (코스) - 이름, 이름" 한 줄씩.
export function buildShareText(races: CompetitionRaceRow[], year: number, today = new Date()): string {
  const asOf = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric" }).format(today);
  const lines = [`${year}년 대회 접수 현황 (${asOf} 기준)`];
  let month = 0;
  for (const race of [...races].sort((a, b) => a.startDate.localeCompare(b.startDate))) {
    if (race.month !== month) {
      month = race.month;
      lines.push("", `[${month}월]`);
    }
    // "4/3(토)" → "4.3", "4/9~11" → "4.9~11"
    const date = race.dateLabel.replace(/\([^)]*\)/g, "").replace(/\//g, ".").trim();
    let name = race.raceName.trim();
    const course = race.courseDetail?.trim() ?? "";
    // 대회명이 "챌린지 군산 T100"인데 코스가 T50인 경우 "T100 (T50)"처럼 보이지 않게 뒤의 T100을 뗀다
    if (/^T\d+$/.test(course)) name = name.replace(/\s+T\d+$/, "");
    const squash = (s: string) => s.replace(/\s/g, "");
    const courseText = course && !squash(name).includes(squash(course)) ? ` (${course})` : "";
    const who = race.isPending ? [] : race.participants.map((p) => p.name);
    lines.push(`${date} ${name}${courseText}${who.length ? ` - ${who.join(", ")}` : ""}`);
  }
  return lines.join("\n");
}
