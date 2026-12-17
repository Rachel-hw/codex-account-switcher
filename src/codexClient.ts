import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Notice } from "./operations";
import { num, timestamp, masked, Reading } from "./quota";

type Session = { accessToken: string; chatgptAccountId: string; chatgptPlanType?: string };
export type IsolatedRequest =
  | { kind: "stats"; signal: AbortSignal }
  | { kind: "activate"; signal: AbortSignal; beforeSend: () => Promise<void> };
type Request =
  | { kind: "login"; signal?: AbortSignal; open: (url: string) => Promise<unknown> }
  | { kind: "usage"; signal: AbortSignal; session?: Session }
  | (IsolatedRequest & { session: Session });

// 只使用桌面端自带的 stdio 接口，无监听端口。原始响应和登录 URL 不传给日志。
export async function requestCodex(binary: string, dir: string, request: Request) {
  const login = request.kind === "login";
  const session = login ? undefined : request.session;
  const store = session ? "ephemeral" : "file";
  const fail = new Notice(
    login
      ? "登录未完成，请重试"
      : request.kind === "stats"
        ? "暂时无法获取用量，请稍后重试"
        : "额度暂不可用，请按 ⌘R 重试",
  );
  const canceled = new Notice("已取消登录，可以重试");
  if (request.signal?.aborted) throw login ? canceled : fail;
  const child = spawn(binary, ["app-server", "-c", `cli_auth_credentials_store="${store}"`], {
    cwd: dir,
    env: { ...process.env, CODEX_HOME: dir },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
  const stop = () => {
    child.kill("SIGKILL");
  };
  child.on("error", () => child.stdout.destroy());
  child.stdin.on("error", stop);
  const timer = setTimeout(stop, login ? 300_000 : request.kind === "activate" ? 60_000 : 15_000);
  request.signal?.addEventListener("abort", stop, { once: true });
  const send = (method: string, params: unknown, id?: number) =>
    child.stdin.write(JSON.stringify({ method, params, id }) + "\n");
  try {
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let seq = 0;
    // 同一进程只串行发送 RPC。忽略无关通知，不把服务端错误或凭证传给 UI。
    async function receive(matches: (message: { id?: number; method?: string }) => boolean) {
      for (;;) {
        const line = await lines.next();
        if (line.done || request.signal?.aborted) throw fail;
        const msg = JSON.parse(line.value);
        if (session && msg.method === "account/chatgptAuthTokens/refresh")
          throw new Notice("备用登录需更新，请切换到该账号后刷新");
        if (msg.method && msg.id !== undefined) throw fail;
        if (matches(msg)) return msg;
      }
    }
    async function call(method: string, params: unknown = {}) {
      if (child.killed || request.signal?.aborted) throw fail;
      const id = ++seq;
      send(method, params, id);
      const { result } = await receive((msg) => msg.id === id);
      if (!result) throw fail;
      return result;
    }
    const init = await call("initialize", {
      clientInfo: { name: "raycast_codex_accounts", version: "1.0" },
      capabilities: { experimentalApi: !!session },
    });
    if ((session || init.codexHome) && init.codexHome !== dir) throw fail;
    send("initialized", {});
    if (login) {
      const { authUrl, loginId } = await call("account/login/start", { type: "chatgpt" });
      const url = new URL(authUrl);
      if (url.origin !== "https://auth.openai.com" || url.username || url.password || !loginId) throw fail;
      void request.open(url.toString()).catch(stop);
      for (;;) {
        const { params } = await receive((msg) => msg.method === "account/login/completed");
        if (params?.loginId !== loginId) continue;
        if (!params.success) throw fail;
        return;
      }
    }
    if (session) {
      const auth = await call("account/login/start", { type: "chatgptAuthTokens", ...session });
      if (auth.type !== "chatgptAuthTokens") throw fail;
    }
    if (request.kind === "stats") return await call("account/usage/read");
    const quota = await call("account/rateLimits/read");
    if (request.kind === "usage") return quota;

    const owner = { accountId: request.session.chatgptAccountId };
    if (quota.accountId !== owner.accountId) throw fail;
    const { week, short } = localReading(quota, owner);
    if (week.used === undefined || !week.reset || week.reset <= Date.now()) throw fail;
    if (week.used > 0) return { status: "used", next: week.reset, used: week.used };
    if (quota.ordinaryUsageAllowed !== true || (short.used ?? 0) >= 100) throw fail;

    // 只允许无项目、无工具环境的只读临时会话。先持久化本周期的发送标记。
    const start = await call("thread/start", {
      ephemeral: true,
      cwd: dir,
      approvalPolicy: "never",
      sandbox: "read-only",
      environments: [],
      dynamicTools: [],
      useSearchMcp: false,
      config: {
        web_search: "disabled",
        features: { shell_tool: false, multi_agent: false, apps: false, plugins: false },
      },
      baseInstructions: "Reply only OK. Never use tools.",
    });
    const threadId = start.thread?.id;
    if (
      !threadId ||
      start.thread.ephemeral !== true ||
      start.sandbox?.type !== "readOnly" ||
      start.sandbox.networkAccess !== false ||
      start.approvalPolicy !== "never" ||
      start.instructionSources?.length
    )
      throw fail;
    await request.beforeSend();
    const turn = await call("turn/start", {
      threadId,
      environments: [],
      input: [{ type: "text", text: "Reply OK.", text_elements: [] }],
    });
    if (!turn.turn?.id) throw fail;
    for (;;) {
      const { params } = await receive((msg) => msg.method === "turn/completed");
      if (params?.threadId !== threadId || params.turn?.id !== turn.turn.id) continue;
      if (params.turn.status !== "completed") throw fail;
      break;
    }
    const after = await call("account/rateLimits/read");
    if (after.accountId !== owner.accountId) throw fail;
    const latest = localReading(after, owner).week;
    return { status: "sent", next: latest.reset, used: latest.used };
  } catch (error) {
    if (error instanceof Notice && session) throw error;
    if (login && request.signal?.aborted) throw canceled;
    throw fail;
  } finally {
    clearTimeout(timer);
    request.signal?.removeEventListener("abort", stop);
    child.stdin.end();
    const kill = setTimeout(stop, 500);
    await closed;
    clearTimeout(kill);
  }
}

type Usage = {
  accountId?: string;
  rateLimits?: { planType?: string; primary?: Window; secondary?: Window };
  rateLimitResetCredits?: {
    availableCount?: number;
    credits?: { status: string; expiresAt?: number }[];
  };
};
type Window = {
  usedPercent: number;
  windowDurationMins?: number;
  resetsAt?: number;
};
export function localReading(result: Usage, owner: { accountId: string; email?: string; plan?: string }) {
  if (!result?.rateLimits || (result.accountId && result.accountId !== owner.accountId)) throw Error();
  const { primary, secondary, planType } = result.rateLimits;
  const data: Reading = {
    email: masked(owner.email),
    plan: typeof planType === "string" ? planType : owner.plan,
    week: {},
    short: {},
    month: {},
    readAt: Date.now(),
  };
  for (const window of [primary, secondary]) {
    const duration = num(window?.windowDurationMins);
    if (!duration || !window) continue;
    const key =
      duration === 10080 ? "week" : duration >= 40320 ? "month" : duration < 1440 ? "short" : undefined;
    if (key)
      data[key] = {
        used: num(window.usedPercent),
        reset: timestamp(window.resetsAt),
        duration: duration * 60,
      };
  }
  const cards = result.rateLimitResetCredits;
  const count = num(cards?.availableCount);
  if (count !== undefined && Number.isInteger(count)) {
    const expires: number[] = [];
    if (count && Array.isArray(cards?.credits)) {
      for (const card of cards.credits) {
        const ms = timestamp(card?.expiresAt);
        if (card?.status === "available" && ms) expires.push(ms);
      }
    }
    data.cards = { count, expires: expires.sort((a, b) => a - b) };
  }
  return data;
}
