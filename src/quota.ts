import type { Snapshot } from "./operations";

export type WindowUsage = { used?: number; reset?: number; duration?: number };
export type Tickets = { count: number; expires: number[] };
export type Reading = {
  email?: string;
  plan?: string;
  week: WindowUsage;
  month: WindowUsage;
  short: WindowUsage;
  cards?: Tickets;
  readAt: number;
};
// 沿用 v0.0.2 的独立账号历史结构。每份快照只属于本机记录的登录和工作区。
export type History = Record<string, { data: Reading }>;
export type Display = { data: Reading; source: "current" | "cached" };
export function dashboard(state: Snapshot, current: Reading | undefined, saved: History) {
  const views: Record<string, Display> = Object.create(null);
  const history: History = Object.create(null);
  for (const { id } of state.profiles) {
    const live = id === state.activeProfileId ? current : undefined;
    const data = live ?? saved[id]?.data;
    if (!data?.week || !data.month || !data.short || !Number.isFinite(data.readAt)) continue;
    views[id] = { data, source: live ? "current" : "cached" };
    history[id] = { data };
  }
  return { views, history };
}
export type Dashboard = ReturnType<typeof dashboard>;
export function num(x: unknown) {
  return typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : undefined;
}
export function timestamp(x: unknown) {
  const value = num(x);
  if (!value) return;
  const ms = value < 1e12 ? value * 1000 : value;
  return ms <= 8.64e15 ? ms : undefined;
}
export function masked(value: unknown) {
  if (typeof value !== "string" || !value.includes("@")) return;
  const [name, domain] = value.split("@");
  return (name.includes("*") ? name : name.slice(0, 1) + "***") + "@" + domain;
}

// CLI 返回的是已用百分比，缺读数、已重置或刷新失败均不能推断为满额。
export function remaining(w: WindowUsage, now = Date.now()) {
  if (w.used === undefined || (w.reset && w.reset <= now)) return;
  return Math.round(Math.max(0, 100 - w.used) * 10) / 10;
}
export function dateTime(ms?: number) {
  if (!ms) return "未提供";
  return new Date(ms).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
export function countdown(ms: number, now = Date.now()) {
  if (ms <= now) return "已到期，待刷新";
  const min = Math.ceil((ms - now) / 60000);
  const hours = Math.floor(min / 60);
  return hours >= 24
    ? Math.floor(hours / 24) + " 天 " + (hours % 24) + " 小时"
    : hours
      ? hours + " 小时 " + (min % 60) + " 分钟"
      : min + " 分钟";
}
