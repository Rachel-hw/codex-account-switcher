import type { Snapshot } from "./operations";

export type WindowUsage = { used?: number; reset?: number; duration?: number };
export type Tickets = { count: number; expires: number[] };
export type Reading = {
  key?: string;
  email?: string;
  plan?: string;
  week: WindowUsage;
  month: WindowUsage;
  short: WindowUsage;
  cards?: Tickets;
  readAt: number;
  warning?: string;
};
export type PanelRow = { slot: string; data: Reading };
export type Saved = { data: Reading; manual?: boolean };
export type History = Record<string, Saved>;
export type Display = {
  data: Reading;
  source: "current" | "matched" | "manual" | "cached" | "pool";
  manual?: boolean;
};
export type Dashboard = { native: Record<string, Display>; unlinked: PanelRow[]; history: History };
type Obj = Record<string, unknown>;
function obj(x: unknown): Obj {
  return x && typeof x === "object" ? (x as Obj) : {};
}
function num(x: unknown) {
  return typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : undefined;
}
function timestamp(x: unknown) {
  const value = num(x);
  if (!value) return;
  const ms = value < 1e12 ? value * 1000 : value;
  return ms <= 8.64e15 ? ms : undefined;
}
function masked(value: unknown) {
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
export function parseTickets(value: unknown): Tickets | undefined {
  const raw = obj(value);
  const count = num(raw.available_count);
  if (count === undefined || !Number.isInteger(count)) return;
  const expires: number[] = [];
  if (count && Array.isArray(raw.credits))
    for (const entry of raw.credits) {
      const card = obj(entry);
      if (card.status !== "available") continue;
      const ms =
        typeof card.expires_at === "string" ? Date.parse(card.expires_at) : timestamp(card.expires_at);
      if (ms && Number.isFinite(ms)) expires.push(ms);
    }
  return { count, expires: expires.sort((a, b) => a - b) };
}

export function panelRows(payload: unknown, now = Date.now()): PanelRow[] {
  const accounts = obj(payload).accounts;
  if (!Array.isArray(accounts)) throw new Error("Invalid account response");
  const rows: PanelRow[] = [];
  for (const item of accounts) {
    const a = obj(item);
    if (
      a.provider !== "openai" ||
      typeof a.id !== "string" ||
      (a.id === "__main__" ? a.slotKind !== "native-main" : a.slotKind !== "pool")
    )
      continue;
    const q = obj(a.quota);
    const status = obj(a.quotaRefresh).status;
    const key =
      typeof a.upstreamAccountKey === "string" && /^uai1_[a-f0-9]{64}$/.test(a.upstreamAccountKey)
        ? a.upstreamAccountKey
        : undefined;
    rows.push({
      slot: a.id,
      data: {
        key,
        readAt: now,
        email: masked(a.email),
        plan: typeof a.plan === "string" ? a.plan : undefined,
        week: { used: num(q.weeklyPercent), reset: timestamp(q.weeklyResetAt) },
        month: { used: num(q.monthlyPercent), reset: timestamp(q.monthlyResetAt) },
        short: {
          used: num(q.fiveHourPercent) ?? num(q.shortPercent),
          reset: timestamp(q.fiveHourResetAt) ?? timestamp(q.shortResetAt),
          duration: num(q.fiveHourPercent) !== undefined ? 18000 : num(q.shortWindowSeconds),
        },
        warning: a.needsReauth
          ? "需要重新登录"
          : status && status !== "ok"
            ? "刷新未成功，仅供参考"
            : undefined,
      },
    });
  }
  return rows;
}

// 原生 profile ID 与额度池 slot ID 属于不同命名空间。优先使用当前登录，
// 其他账号只复用已观察到的稳定标识或用户显式关联。绝不按顺序、邮箱或套餐猜测。
export function dashboard(snapshot: Snapshot, rows: PanelRow[], previous: History): Dashboard {
  const native: Record<string, Display> = Object.create(null);
  const history: History = Object.create(null);
  const main = rows.find((r) => r.slot === "__main__");
  const pool = rows.filter((r) => r.slot !== "__main__" && (!main?.data.key || r.data.key !== main.data.key));
  const matched = new Set<string>();
  for (const p of snapshot.profiles) {
    const last = previous[p.id];
    if (p.state === "active" && main) {
      const current = main.data;
      if (last?.data?.key && current.key && last.data.key !== current.key && !last.manual) {
        native[p.id] = { data: { ...current, warning: "登录身份有变，请核对当前账号" }, source: "current" };
        history[p.id] = last;
        continue;
      }
      native[p.id] = { data: current, source: "current" };
      history[p.id] = { data: current };
      continue;
    }
    if (!last?.data || (main?.data.key && last.data.key === main.data.key)) continue;
    const matches = pool.filter((r) => r.data.key && r.data.key === last.data.key);
    const live = matches.length === 1 && !matched.has(matches[0].slot) ? matches[0] : undefined;
    if (live) matched.add(live.slot);
    const data = live?.data ?? last.data;
    history[p.id] = { data, manual: last.manual };
    native[p.id] = {
      data,
      manual: last.manual,
      source: live ? (last.manual ? "manual" : "matched") : "cached",
    };
  }
  return { native, history, unlinked: pool.filter((r) => !matched.has(r.slot)) };
}

export async function readTickets(
  rows: PanelRow[],
  read: (slot: string) => Promise<unknown>,
  cancelled: () => boolean,
) {
  // 限制同时运行的 ocx 子进程。单个账号的卡券查询失败不影响其他账号。
  const queue = rows.filter((r) => !r.data.warning);
  async function worker() {
    while (queue.length && !cancelled()) {
      const row = queue.shift()!;
      try {
        row.data.cards = parseTickets(await read(row.slot));
      } catch {
        row.data.cards = undefined;
      }
    }
  }
  await Promise.all([worker(), worker()]);
}
