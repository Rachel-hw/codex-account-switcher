import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Notice } from "./operations";
import { num, timestamp, masked, Reading } from "./quota";

type Request =
  { kind: "login"; open: (url: string) => Promise<unknown> } | { kind: "usage"; signal: AbortSignal };

// 只使用桌面端自带的 stdio 接口，无监听端口。原始响应和登录 URL 不传给日志。
export async function requestCodex(binary: string, dir: string, request: Request) {
  const login = request.kind === "login";
  const fail = new Notice(login ? "登录未完成，请更新 Codex 桌面端后重试" : "额度暂不可用，请按 ⌘R 重试");
  if (!login && request.signal.aborted) throw fail;
  const child = spawn(binary, ["app-server", "-c", 'cli_auth_credentials_store="file"'], {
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
  const timer = setTimeout(stop, login ? 300_000 : 15_000);
  if (!login) request.signal.addEventListener("abort", stop, { once: true });
  const send = (method: string, params: unknown, id?: number) =>
    child.stdin.write(JSON.stringify({ method, params, id }) + "\n");
  try {
    const lines = createInterface({ input: child.stdout });
    send(
      "initialize",
      {
        clientInfo: { name: "raycast_codex_accounts", version: "1.0" },
        capabilities: { experimentalApi: false },
      },
      1,
    );
    let started = false;
    let loginId: string | undefined;
    for await (const line of lines) {
      const msg = JSON.parse(line);
      if (msg.id === 1 && !started) {
        if (!msg.result || (msg.result.codexHome && msg.result.codexHome !== dir)) throw fail;
        started = true;
        send("initialized", {});
        if (login) send("account/login/start", { type: "chatgpt" }, 2);
        else send("account/rateLimits/read", {}, 2);
      } else if (started && msg.id === 2 && !loginId) {
        if (!msg.result) throw fail;
        if (!login) return msg.result;
        const url = new URL(msg.result.authUrl);
        if (url.origin !== "https://auth.openai.com" || url.username || url.password || !msg.result.loginId)
          throw fail;
        loginId = msg.result.loginId;
        await request.open(url.toString());
      } else if (
        login &&
        loginId &&
        msg.method === "account/login/completed" &&
        msg.params?.loginId === loginId
      ) {
        if (!msg.params.success) throw fail;
        return;
      }
    }
    throw fail;
  } catch {
    throw fail;
  } finally {
    clearTimeout(timer);
    if (!login) request.signal.removeEventListener("abort", stop);
    child.stdin.end();
    const kill = setTimeout(stop, 500);
    await closed;
    clearTimeout(kill);
  }
}

type Usage = {
  accountId?: string;
  rateLimits?: { planType?: string; primary?: Window; secondary?: Window };
  rateLimitResetCredits?: { availableCount?: number; credits?: { status: string; expiresAt?: number }[] };
};
type Window = { usedPercent: number; windowDurationMins?: number; resetsAt?: number };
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
