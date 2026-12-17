import type { WindowUsage } from "./quota";

// v1 是逐账号授权。不能把旧授权推断成允许向所有现有和未来账号发消息。
export const scheduleKey = "weekly-global-v2";
export const legacyKey = "weekly-schedule-v1";
export const tickKey = "weekly-last-tick-v2";
export const cloudInterval = 4 * 60 * 60_000;
export type Plan = {
  next?: number;
  used?: number;
  status: "ready" | "sent" | "used" | "unknown" | "retry" | "paused";
  checked?: number;
  sentAt?: number;
  retries?: number;
};
export type Schedule = {
  // 每次开启生成新版本号，关闭后旧任务不再有发送权限。
  version?: string;
  plans: Record<string, Plan>;
  lastFull?: number;
};
export const off = (): Schedule => ({ plans: {} });
export function parseSchedule(encoded?: string): Schedule {
  if (!encoded) return off();
  const data: Schedule = JSON.parse(encoded);
  if (
    !data?.version ||
    typeof data.version !== "string" ||
    !data.plans ||
    typeof data.plans !== "object" ||
    Array.isArray(data.plans)
  )
    throw Error();
  for (const [id, r] of Object.entries(data.plans)) {
    if (
      !/^local-[a-f0-9]{64}$/.test(id) ||
      !["ready", "sent", "used", "unknown", "retry", "paused"].includes(r?.status) ||
      (r.next !== undefined && !validTime(r.next)) ||
      (r.used !== undefined && !percent(r.used))
    )
      throw Error();
  }
  return data;
}
const validTime = (n: number) => Number.isSafeInteger(n) && n > 0;
function percent(n?: number): n is number {
  return n !== undefined && Number.isFinite(n) && n >= 0 && n <= 100;
}
const paused = (p: Plan) => p.status === "unknown" || p.status === "paused";

// 定时频率只由 Raycast 的 interval 控制。开启时面板刚做过首次查询，初始化无需再查一次。
export function shouldQuery(schedule: Schedule, initializedVersion?: string) {
  return !!schedule.version && (initializedVersion !== schedule.version || !schedule.lastFull);
}

export function failed(previous?: Plan): Plan {
  if (previous && paused(previous)) return previous;
  const retries = (previous?.retries ?? 0) + 1;
  return { ...previous, retries, status: retries >= 3 ? "paused" : "retry" };
}

export type Decision = { plan: Plan; activate: boolean };
export function observe(previous: Plan | undefined, week: WindowUsage, now = Date.now()): Decision {
  const { used, reset } = week;
  if (previous && paused(previous)) return { plan: previous, activate: false };
  if (!percent(used) || !reset || !validTime(reset) || reset <= now || reset > now + 8 * 86400000)
    return { plan: failed(previous), activate: false };
  const natural = !!previous?.next && previous.next <= now;
  const restored = (previous?.used ?? 0) > 0 && used === 0;
  // 首个样本只建立基线。重置前后均为满额时不凭日期漂移发送，也不把自然到期不断推迟。
  if (previous && (natural || restored) && used === 0) {
    return { plan: previous, activate: true };
  }
  const next = previous?.next && !natural && used === 0 ? Math.min(previous.next, reset) : reset;
  const plan: Plan = {
    next,
    used,
    checked: now,
    sentAt: previous?.sentAt,
    status: natural ? "used" : "ready",
  };
  return { plan, activate: false };
}

type Result = { status: "used" | "sent"; next?: number; used?: number };
// 复核和发消息分开。发送前必须先持久化标记，结果不明时宁可暂停也不补发。
export async function activate(
  plan: Plan,
  claim: (marker: Plan) => Promise<void>,
  run: (beforeSend: () => Promise<void>) => Promise<Result>,
): Promise<Plan> {
  let marker: Plan | undefined;
  try {
    const result = await run(async () => {
      if (marker) throw Error();
      const record: Plan = { ...plan, status: "unknown", checked: Date.now() };
      await claim(record);
      marker = record;
    });
    const now = Date.now();
    if (
      !result.next ||
      result.next <= now ||
      result.next > now + 8 * 86400000 ||
      (result.status === "sent" && !marker)
    )
      return marker ?? failed(plan);
    return {
      status: result.status,
      next: result.next,
      checked: now,
      used: result.used,
      sentAt: result.status === "sent" ? now : plan.sentAt,
    };
  } catch {
    return marker ?? failed(plan);
  }
}

export async function queryBatch(ids: string[], query: (id: string) => Promise<void>) {
  const queue = ids.slice();
  async function worker() {
    for (let id = queue.shift(); id; id = queue.shift()) await query(id);
  }
  await Promise.all(Array.from({ length: Math.min(2, queue.length) }, worker));
}
