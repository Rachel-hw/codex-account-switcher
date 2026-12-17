import assert from "node:assert/strict";
import { test } from "node:test";
import { countdown, dashboard, panelRows, parseTickets, readTickets, remaining } from "../src/quota";
import { Snapshot } from "../src/operations";

const profiles = (id: string): Snapshot => ({
  activeProfileId: id,
  profiles: ["a", "b", "c"].map((key) => ({
    id: key,
    label: key,
    state: key === id ? "active" : "inactive",
  })),
});
const slot = (id: string, identity: string, used: number) => ({
  provider: "openai",
  id,
  slotKind: id === "__main__" ? "native-main" : "pool",
  active: id !== "__main__",
  upstreamAccountKey: "uai1_" + identity.repeat(64),
  email: "example@example.invalid",
  plan: "plus",
  quota: {
    weeklyPercent: used,
    weeklyResetAt: 1900000000,
    shortWindowSeconds: 18000,
    shortPercent: 25,
    shortResetAt: 1900000000000,
  },
});
const rows = () => panelRows({ accounts: [slot("__main__", "a", 22), slot("pool-b", "b", 0)] });
test("percentages use remaining capacity, handle 0 and seconds or ms", () => {
  const [a, b] = rows();
  assert.equal(remaining(a.data.week, 0), 78);
  assert.equal(remaining(b.data.week, 0), 100);
  assert.equal(a.data.week.reset, 1900000000000);
  assert.equal(a.data.short.reset, a.data.week.reset);
  assert.equal(remaining(a.data.short, 0), 75);
  assert.equal(remaining({ used: 105 }), 0);
  assert.equal(remaining({}), undefined);
  assert.equal(remaining({ used: 0, reset: 1000 }, 1000), undefined);
  assert.equal(countdown(61000, 1000), "1 分钟");
  assert.equal(a.data.email, "e***@example.invalid");
});
test("never pair an inactive login by position, pool selection, label or masked email", () => {
  const board = dashboard(profiles("a"), rows(), {});
  assert.equal(board.native.a.data.week.used, 22);
  assert.equal(board.native.b, undefined);
  assert.equal(board.unlinked[0].slot, "pool-b");
});
test("known upstream keys can follow logins without reusing the moving main slot", () => {
  const previous = dashboard(profiles("a"), rows(), {});
  const activeB = dashboard(
    profiles("b"),
    panelRows({ accounts: [slot("__main__", "b", 61), slot("pool-b", "b", 77)] }),
    previous.history,
  );
  assert.equal(activeB.native.a.source, "cached");
  assert.equal(activeB.native.b.data.week.used, 61);
  assert.equal(activeB.unlinked.length, 0);
  const back = dashboard(profiles("a"), rows(), activeB.history);
  assert.equal(back.native.b.source, "matched");
  assert.equal(back.native.b.data.week.used, 0);
  assert.equal(back.unlinked.length, 0);
});
test("manual links are superseded on login and never routed to a different pool identity", () => {
  const manual = { b: { manual: true, data: rows()[1].data } };
  const first = dashboard(profiles("a"), rows(), manual);
  assert.equal(first.native.b.source, "manual");
  const next = dashboard(
    profiles("a"),
    panelRows({ accounts: [slot("__main__", "a", 3), slot("pool-b", "c", 20)] }),
    first.history,
  );
  assert.equal(next.native.b.source, "cached");
  assert.equal(next.unlinked.length, 1);
  const login = dashboard(profiles("b"), panelRows({ accounts: [slot("__main__", "d", 80)] }), next.history);
  assert.equal(login.native.b.data.week.used, 80);
  assert(!login.history.b.manual);
});
test("unmatched, duplicate, or missing keys never auto-link", () => {
  const manual = { b: { manual: true, data: rows()[1].data } };
  const duplicate = dashboard(profiles("a"), [...rows(), { ...rows()[1], slot: "other" }], manual);
  assert.equal(duplicate.native.b.source, "cached");
  assert.equal(duplicate.unlinked.length, 2);
  assert.equal(dashboard(profiles("a"), [], {}).native.a, undefined);
});
test("tickets expose only available count and valid expiration times", () => {
  const cards = parseTickets({
    available_count: 1,
    credits: [
      { status: "consumed", expires_at: "2030-10-01T00:00:00Z" },
      { id: "secret-id", status: "available", expires_at: "2030-11-01T00:00:00Z" },
      { status: "available", expires_at: "invalid" },
    ],
  });
  assert.deepEqual(cards, { count: 1, expires: [Date.parse("2030-11-01T00:00:00Z")] });
  assert.deepEqual(parseTickets({ available_count: 0 }), { count: 0, expires: [] });
  assert.equal(parseTickets({}), undefined);
});
test("an account without cards data does not block the other accounts", async () => {
  const data = rows();
  await readTickets(
    data,
    async (id) => {
      if (id === "__main__") throw Error();
      return { available_count: 3 };
    },
    () => false,
  );
  assert.equal(data[0].data.cards, undefined);
  assert.equal(data[1].data.cards?.count, 3);
  let calls = 0;
  await readTickets(
    data,
    async () => ++calls,
    () => true,
  );
  assert.equal(calls, 0);
});
