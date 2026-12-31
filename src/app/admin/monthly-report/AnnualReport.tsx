import type { AnnualReport as Report } from "@/lib/monthly-report";
import WeeklyBarChart from "./WeeklyBarChart";
import { CARD, Badge, CategoryTag, StatTile, RANK_MEDAL } from "./report-ui";

function Tile({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div>
      <StatTile label={label} value={value} unit={unit} />
      <p className="text-center text-[10px] text-ink-faint mt-1">{label}</p>
    </div>
  );
}

function Rank({ rank, name, value }: { rank: number; name: string; value: string }) {
  return (
    <li
      className="flex items-center gap-3 rounded-sm px-3 py-2"
      style={{ background: rank === 1 ? "var(--gold-soft)" : "var(--paper)" }}
    >
      <span className="w-8 text-center font-mono-brand font-bold text-ink-soft">{rank <= 3 ? RANK_MEDAL[rank] : rank}</span>
      <span className="flex-1 text-ink font-medium">{name}</span>
      <span className="font-mono-brand font-bold text-accent [font-variant-numeric:tabular-nums]">{value}</span>
    </li>
  );
}

export default function AnnualReport({ report }: { report: Report }) {
  const { year, training, races, next } = report;
  return (
    <>
      <div className={CARD}>
        <Badge>{year}년</Badge>
        <h2 className="font-display text-3xl text-ink leading-tight mb-2">
          {year}년 <span className="text-accent">연간 결산</span>
        </h2>
        <p className="text-sm text-ink-soft">세종철인이 한 해 동안 함께 쌓은 기록입니다.</p>
        <p className="text-xs text-ink-faint mt-4">
          🔗 sejong-ironman-hub.vercel.app · 생성일 {report.generatedAt}
          {report.isPartial ? " (생성일까지의 기록)" : ""}
        </p>
      </div>

      <div className={CARD}>
        <Badge>📊 {year}년 훈련 현황</Badge>
        <div className="grid grid-cols-3 gap-2 mb-4">
          <Tile label="정기훈련·공식행사·공식대회" value={String(training.sessionCount)} unit="회" />
          <Tile label="누적 참석 연인원" value={String(training.totalAttendance)} unit="명" />
          <Tile label="함께한 회원" value={String(training.attendeeCount)} unit="명" />
          <Tile label="회당 평균 참석" value={training.averageAttendance.toFixed(1)} unit="명" />
          <Tile
            label={training.maxAttendance ? `최다 참석 (${training.maxAttendance.date.slice(5)})` : "최다 참석"}
            value={training.maxAttendance ? String(training.maxAttendance.count) : "—"}
            unit="명"
          />
        </div>
        {training.prev && (
          <p className="text-sm text-ink-soft mb-4">
            {training.prev.year}년 같은 기간: {training.prev.sessionCount}회 · 누적 {training.prev.totalAttendance}명 · 회당 평균{" "}
            {training.prev.averageAttendance.toFixed(1)}명
          </p>
        )}
        <p className="text-xs text-ink-faint mb-1">월별 회당 평균 참석 인원</p>
        <WeeklyBarChart data={training.monthlyAverage} />
      </div>

      <div className={CARD}>
        <Badge>🏆 {year}년 세철포인트 TOP10</Badge>
        {report.pointsTop.length === 0 ? (
          <p className="text-sm text-ink-faint">세철포인트 기록이 없습니다.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {report.pointsTop.map((r) => (
              <Rank key={r.memberId} rank={r.rank} name={r.name} value={`${r.points}P`} />
            ))}
          </ul>
        )}
      </div>

      <div className={CARD}>
        <Badge>🔥 {year}년 꾸준함</Badge>
        {report.retention && (
          <p className="text-sm text-ink mb-4">
            {report.retention.prevYear}년에 함께한 {report.retention.prevCount}명 중{" "}
            <b className="text-accent">{report.retention.retained}명</b>이 올해도 함께했고 ({Math.round(report.retention.rate * 100)}%),{" "}
            <b className="text-accent">{report.retention.newcomers}명</b>이 새로 함께했습니다.
          </p>
        )}
        <p className="text-xs text-ink-faint mb-1">연속 출석 TOP5 (빠지지 않고 이어서 나온 훈련일 수)</p>
        <ul className="flex flex-col gap-1.5">
          {report.streakTop.map((r) => (
            <Rank key={r.memberId} rank={r.rank} name={r.name} value={`${r.streak}일 연속`} />
          ))}
        </ul>
      </div>

      {report.places.length > 0 && (
        <div className={CARD}>
          <Badge>📍 {year}년 자주 간 훈련 장소</Badge>
          <ul className="flex flex-col gap-1.5">
            {report.places.map((p) => (
              <li key={p.place} className="flex items-center justify-between bg-paper rounded-sm px-3 py-2">
                <span className="text-ink font-medium">{p.place}</span>
                <span className="text-sm text-ink font-mono-brand">
                  {p.sessions}회 · 평균 {p.average.toFixed(1)}명
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={CARD}>
        <Badge>🎉 {year}년 대회 출전</Badge>
        <div className="grid grid-cols-3 gap-2 mb-4">
          <Tile label={`출전 대회 (코스 ${races.courseCount}개)`} value={String(races.eventCount)} unit="개" />
          <Tile label="참가 연인원" value={String(races.totalParticipants)} unit="명" />
          <Tile label="출전한 사람" value={String(races.athleteCount)} unit="명" />
        </div>
        <ul className="flex flex-col gap-1.5 mb-4">
          {races.byCategory.map((c) => (
            <li key={c.category} className="flex items-center justify-between bg-paper rounded-sm px-3 py-2">
              <CategoryTag category={c.category} />
              <span className="text-sm text-ink font-mono-brand">
                {c.eventCount}개 대회 · {c.participants}명
              </span>
            </li>
          ))}
        </ul>
        {races.topEvents.length > 0 && (
          <>
            <p className="text-xs text-ink-faint mb-1">가장 많이 함께 나간 대회</p>
            <ul className="flex flex-col gap-1.5">
              {races.topEvents.map((r) => (
                <li key={r.key} className="flex items-center justify-between gap-3 bg-paper rounded-sm px-3 py-2">
                  <span className="min-w-0 text-sm text-ink">
                    {r.raceName}
                    <span className="text-xs text-ink-faint font-mono-brand ml-2">{r.dateLabel}</span>
                  </span>
                  <span className="font-mono-brand font-bold text-accent shrink-0">{r.participantCount}명</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {races.topAthletes.length > 0 && (
        <div className={CARD}>
          <Badge>🏃 {year}년 최다 출전</Badge>
          <ul className="flex flex-col gap-1.5">
            {races.topAthletes.map((r, i) => (
              <Rank key={r.name + i} rank={r.rank} name={r.name} value={`${r.count}회`} />
            ))}
          </ul>
        </div>
      )}

      <div className={`${CARD} print:!break-after-auto`}>
        <Badge>📢 {next.year}년 예고</Badge>
        <h3 className="font-display text-2xl text-ink mb-2">
          {next.year}년에도 <span className="text-accent">세종철인</span>과 함께
        </h3>
        <p className="text-sm text-ink-soft">
          현재 대회 계획에 {next.eventCount}개 대회, 참가 연인원 {next.totalParticipants}명이 등록돼 있습니다.
        </p>
        <p className="font-mono-brand text-sm text-accent mt-3">🔗 sejong-ironman-hub.vercel.app</p>
      </div>
    </>
  );
}
