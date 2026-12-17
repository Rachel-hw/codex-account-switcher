import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { activate, shouldQuery, parseSchedule, Plan, failed, observe, queryBatch } from "../src/weekly";
import { activity, period, bars } from "../src/activity";
import { requestCodex } from "../src/codexClient";

const now = Date.UTC(2026, 11, 17, 8);
const day = 86400000;
const next = Date.now() + 7 * day;
const baseline = (n: number, used = 0): Plan => ({
  next: now + n * day,
  used,
  status: "ready",
  checked: now,
});

test("legacy consent and invalid schedules never enable a global sweep", () => {
  assert.equal(shouldQuery(parseSchedule()), false);
  assert.throws(() => parseSchedule(JSON.stringify({ a: baseline(3) })));
  assert.throws(() => parseSchedule(JSON.stringify({ version: "1", plans: { a: baseline(3) } })));
});
test("A expires on the 20th, B on the 24th: query both, only A is eligible", () => {
  const a = baseline(3, 65),
    b = baseline(7);
  const at = now + 3 * day;
  assert.equal(observe(a, { used: 0, reset: at + 7 * day }, at).activate, true);
  const other = observe(b, { used: 0, reset: b.next }, at);
  assert.equal(other.activate, false);
  assert.equal(other.plan.next, b.next);
  assert.equal(observe(a, { used: 3, reset: at + 7 * day }, at).plan.status, "used");
});
test("early grant on the 18th is detected independently of a scheduled reset on the 20th", () => {
  const a = baseline(3, 65),
    at = now + day,
    reset = at + 7 * day;
  for (const date of [reset, a.next]) assert.equal(observe(a, { used: 0, reset: date }, at).activate, true);
  const alreadyUsed = observe(a, { used: 2, reset }, at);
  assert.equal(alreadyUsed.activate, false);
  assert.equal(alreadyUsed.plan.next, reset);
  assert.equal(observe(undefined, { used: 0, reset }, at).activate, false);
  const drift = observe(baseline(3), { used: 0, reset }, at);
  assert.equal(drift.activate, false);
  assert.equal(drift.plan.next, a.next);
  assert.equal(observe(a, { reset }, at).activate, false);
  assert.equal(observe(a, { used: 0, reset: at - 1 }, at).activate, false);
});
test("every scheduled run checks all accounts even after a recent panel refresh", () => {
  const schedule = { version: "v2", plans: { a: baseline(3), b: baseline(7) }, lastFull: now };
  assert.equal(shouldQuery(schedule), true);
  assert.equal(shouldQuery(schedule, "v2"), false);
  assert.equal(shouldQuery({ ...schedule, lastFull: undefined }, "v2"), true);
  assert.equal(shouldQuery(schedule, "older"), true);
});
test("a failed account retries on the next sweep and pauses after three failures", () => {
  const retry = failed(baseline(4, 60));
  const restored = { used: 0, reset: now + 7 * day };
  assert.equal(observe(retry, restored, now).activate, true);
  const paused = failed(failed(retry));
  assert.equal(paused.status, "paused");
  assert.equal(observe(paused, restored, now).activate, false);
});
test("the number of simultaneous quota requests is capped at two", async () => {
  let peak = 0,
    active = 0,
    total = 0;
  await queryBatch(["a", "b", "c", "d", "e"], async () => {
    total++;
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setImmediate(resolve));
    active--;
  });
  assert.equal(peak, 2);
  assert.equal(total, 5);
});
test("claim is saved before sending and a lost response pauses that profile", async () => {
  let stored = baseline(3, 65);
  const plan = await activate(
    stored,
    async (marker) => {
      stored = marker;
    },
    async (claim) => {
      await claim();
      assert.equal(stored.status, "unknown");
      throw Error("no callback");
    },
  );
  assert.equal(plan.status, "unknown");
  assert.equal(observe(plan, { used: 0, reset: next }).activate, false);
});
test("an invalidated claim cannot send and success updates only the new window", async () => {
  let sends = 0;
  const action = async (claim: () => Promise<void>) => {
    await claim();
    sends++;
    return { status: "sent" as const, next, used: 0 };
  };
  await activate(
    baseline(3, 65),
    async () => {
      throw Error("disabled");
    },
    action,
  );
  assert.equal(sends, 0);
  const result = await activate(baseline(3, 65), async () => {}, action);
  assert.equal(sends, 1);
  assert.equal(result.next, next);
  assert.equal(observe(result, { used: 0, reset: next }).activate, false);
});
test("activity uses calendar dates and never guesses a missing day", () => {
  const reading = activity(
    {
      summary: { lifetimeTokens: 2345, peakDailyTokens: 0 },
      dailyUsageBuckets: [
        { startDate: "2026-10-30", tokens: 0 },
        { startDate: "2026-10-28", tokens: 1234 },
        { startDate: "2026-10-23", tokens: 25 },
      ],
    },
    new Date(2026, 9, 31, 12).getTime(),
  );
  assert.equal(reading.days.at(-1)?.tokens, undefined);
  assert.equal(reading.days.at(-2)?.tokens, 0);
  assert.equal(period(reading.days, 7), "1,234 · 2/7 天");
  assert.equal(period(reading.days, 30), "1,259 · 3/30 天");
  assert.equal(reading.summary.lifetime, 2345);
  assert.match(bars(reading.days), /未上报/);
  assert.throws(() => activity({ dailyUsageBuckets: null }));
});
test("temporary sessions validate identity, plan and sandbox before sending a single minimal turn", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "profiles-rpc-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const exe = join(dir, "rpc");
  let claims = 0;
  async function call(mode: string) {
    const quota = {
      ordinaryUsageAllowed: mode !== "blocked",
      accountId: mode === "mismatch" ? "wrong" : "account",
      rateLimits: {
        secondary: { windowDurationMins: 10080, usedPercent: mode === "used" ? 4 : 0, resetsAt: next },
      },
    };
    const fixture = `#!/bin/sh
read init
echo '{"id":1,"result":{"codexHome":"'$CODEX_HOME'"}}'
read initialized
read login
echo '{"id":2,"result":{"type":"chatgptAuthTokens"}}'
read check
case "$check" in *account/usage/read*) echo '{"id":3,"result":{"summary":{"lifetimeTokens":18}}}';exit;; esac
echo '${JSON.stringify({ id: 3, result: quota })}'
read start || exit
case "$start" in *thread/start*ephemeral*read-only*) ;; *)exit 1;; esac
echo '{"id":4,"result":{"thread":{"id":"t","ephemeral":${mode !== "persist"}},"sandbox":{"type":"readOnly","networkAccess":false},"approvalPolicy":"never"}}'
read turn || exit
case "$turn" in *turn/start*Reply*OK*) ;; *)exit 1;; esac
echo '{"id":5,"result":{"turn":{"id":"r"}}}'
echo '{"method":"turn/completed","params":{"threadId":"t","turn":{"id":"r","status":"completed"}}}'
read check
case "$check" in *account/rateLimits/read*) echo '${JSON.stringify({ id: 6, result: quota })}';; esac
`;
    await writeFile(exe, fixture, { mode: 0o700 });
    const session = { accessToken: "test", chatgptAccountId: "account" };
    const signal = new AbortController().signal;
    return requestCodex(
      exe,
      dir,
      mode === "stats"
        ? { kind: "stats", session, signal }
        : {
            kind: "activate",
            session,
            signal,
            beforeSend: async () => {
              claims++;
            },
          },
    );
  }
  assert.equal((await call("stats")).summary.lifetimeTokens, 18);
  for (const mode of ["mismatch", "blocked", "persist"]) await assert.rejects(call(mode));
  assert.deepEqual(await call("used"), { status: "used", next, used: 4 });
  assert.equal(claims, 0);
  assert.deepEqual(await call("ok"), { status: "sent", next, used: 0 });
  assert.equal(claims, 1);
});
