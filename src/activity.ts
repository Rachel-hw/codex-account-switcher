type Summary = {
  lifetimeTokens?: number;
  peakDailyTokens?: number;
  currentStreakDays?: number;
  longestStreakDays?: number;
  longestRunningTurnSec?: number;
};
type Payload = { summary?: Summary; dailyUsageBuckets?: { startDate: string; tokens: number }[] | null };
export const activityKey = "token-activity-v1";
export const maxAge = 30 * 60_000;
const valid = (n?: number) => (typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : undefined);
export function dayKey(now: number) {
  const d = new Date(now);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}
export function activity(data: Payload, now = Date.now()) {
  const values = new Map<string, number>();
  for (const row of data?.dailyUsageBuckets ?? []) {
    const tokens = valid(row?.tokens);
    if (tokens !== undefined) values.set(row.startDate, tokens);
  }
  // 按日期对齐。接口可能跳过整天，不能把最近 N 条当作最近 N 天。
  const day = dayKey(now);
  const days = Array.from({ length: 30 }, (_, i) => {
    const date = new Date(day - (29 - i) * 86400000).toISOString().slice(0, 10);
    return { date, tokens: values.get(date) };
  });
  const s = data?.summary;
  const summary = {
    lifetime: valid(s?.lifetimeTokens),
    peak: valid(s?.peakDailyTokens),
    streak: valid(s?.currentStreakDays),
    best: valid(s?.longestStreakDays),
    longest: valid(s?.longestRunningTurnSec),
  };
  if (days.every((d) => d.tokens === undefined) && Object.values(summary).every((n) => n === undefined))
    throw Error();
  return { summary, days, at: now };
}
export type Activity = ReturnType<typeof activity>;
export function formatCount(value?: number) {
  return value === undefined ? "未上报" : value.toLocaleString("en-US");
}
export function period(days: Activity["days"], length: number) {
  const samples = days.slice(-length).flatMap((row) => (row.tokens === undefined ? [] : [row.tokens]));
  if (!samples.length) return "未上报";
  const sum = samples.reduce((a, b) => a + b, 0);
  return formatCount(sum) + (samples.length < length ? " · " + samples.length + "/" + length + " 天" : "");
}
export function bars(days: Activity["days"]) {
  const peak = Math.max(1, ...days.map((d) => d.tokens ?? 0));
  return days
    .map(({ date, tokens }) => {
      const bar =
        tokens === undefined
          ? "·"
          : tokens === 0
            ? "–"
            : "█".repeat(Math.max(1, Math.round((16 * tokens) / peak)));
      return date.slice(5) + "   " + bar.padEnd(16) + "  " + formatCount(tokens).padStart(14);
    })
    .join("\n");
}
