import { test } from "node:test";
import assert from "node:assert/strict";
import { previewStore } from "../src/preview";
import { refreshPanel } from "../src/refreshPanel";
import { Snapshot, switchAccount, Host } from "../src/operations";
import { PanelRow } from "../src/quota";

function state(id = "a"): Snapshot {
  return {
    activeProfileId: id,
    profiles: ["a", "b"].map((v) => ({
      id: v,
      label: "Account " + v,
      state: v === id ? "active" : "inactive",
    })),
  };
}
const data = {
  accounts: [{ provider: "openai", slotKind: "native-main", id: "__main__", quota: { weeklyPercent: 32 } }],
};
const client = { list: async () => data, cards: async () => ({ available_count: 1 }) };
function defer<T>() {
  let resolve!: (v: T) => void;
  const result = new Promise<T>((r) => (resolve = r));
  return { resolve, result };
}
test("account preview survives command changes, stores only display fields, tolerates invalid cache", () => {
  const store = new Map<string, string>();
  const s = state();
  Object.assign(s.profiles[0], { identityHint: "unnecessary" });
  previewStore(store).remember(s);
  assert.deepEqual(previewStore(store).accounts(), state());
  store.forEach((v, k) => store.set(k, "{"));
  assert.equal(previewStore(store).accounts(), undefined);
});
test("a quota preview is only usable for the same account list and active profile within one minute", () => {
  const cache = previewStore(new Map());
  const [now, later] = [Date.now(), Date.now() + 60_001];
  const rows: PanelRow[] = [
    {
      slot: "__main__",
      data: { week: { used: 32 }, month: {}, short: {}, cards: { count: 1, expires: [] }, readAt: now },
    },
  ];
  cache.rememberPanel(state(), rows);
  assert.deepEqual(cache.recent(state(), now), rows);
  assert.equal(cache.recent(state("b"), now), undefined);
  assert.equal(cache.recent(state(), later), undefined);
  const changed = state();
  changed.profiles[0].label = "renamed";
  assert.equal(cache.recent(changed, now), undefined);
  rows[0].data.week.reset = now - 1;
  cache.rememberPanel(state(), rows);
  assert.equal(cache.recent(state(), now), undefined);
  delete rows[0].data.week.reset;
  rows[0].data.cards!.expires = [now];
  cache.rememberPanel(state(), rows);
  assert.equal(cache.recent(state(), now), undefined);
});
test("quota is published while tickets are pending without exposing unverified card data", async () => {
  const shown = defer<PanelRow[]>();
  const tickets = defer<{ available_count: number }>();
  let start = false;
  const full = refreshPanel(
    state(),
    {
      ...client,
      cards: async () => {
        start = true;
        return tickets.result;
      },
    },
    async () => {
      assert(start);
      return state();
    },
    false,
    () => false,
    shown.resolve,
  );
  const partial = await shown.result;
  assert.equal(partial[0].data.week.used, 32);
  assert.equal(partial[0].data.cards, undefined);
  tickets.resolve({ available_count: 2 });
  assert.equal((await full)?.[0].data.cards?.count, 2);
  assert.equal(partial[0].data.cards, undefined);
});
test("stale quota jobs publish nothing and trigger no extra list query", async () => {
  let stale = false;
  const rows = await refreshPanel(
    state(),
    {
      ...client,
      list: async (force) => {
        assert(force);
        stale = true;
        return data;
      },
    },
    async () => assert.fail(),
    true,
    () => stale,
    () => assert.fail(),
  );
  assert.equal(rows, undefined);
});
test("a login change between checks prevents attaching a card to another account", async () => {
  let checks = 0;
  await assert.rejects(
    refreshPanel(
      state(),
      client,
      async () => state(++checks === 1 ? "a" : "b"),
      false,
      () => false,
      () => {},
    ),
    /账号已变化/,
  );
});
test("a switch from cached UI always rechecks the live identity and updates preview on success", async () => {
  const current = state();
  const cache = previewStore(new Map());
  cache.remember(current);
  let writes = 0;
  const host: Host = {
    guard: async () => {},
    processes: async () => [],
    enroll: async () => {},
    switchTo: async () => {
      writes++;
    },
    list: async () => state(writes ? "b" : "a"),
    launch: async () => {},
  };
  await assert.rejects(switchAccount(host, "b", "b", cache.remember), /当前账号已变化/);
  assert.equal(writes, 0);
  await switchAccount(host, "b", "a", cache.remember);
  assert.equal(cache.accounts()?.activeProfileId, "b");
});
