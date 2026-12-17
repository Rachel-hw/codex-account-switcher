import { test } from "node:test";
import assert from "node:assert/strict";
import { previewStore } from "../src/preview";
import { Snapshot, switchAccount, Host } from "../src/operations";
import { Reading } from "../src/quota";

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
test("legacy profiles and pool data are never shown on upgrade", () => {
  const store = new Map([
    ["accounts-v1", JSON.stringify({ snapshot: state(), savedAt: Date.now() })],
    ["recent-panel-v1", "{}"],
  ]);
  assert.equal(previewStore(store).accounts(), undefined);
  assert.equal(previewStore(store).recent(state()), undefined);
});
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
  const reading: Reading = {
    week: { used: 32 },
    month: {},
    short: {},
    cards: { count: 1, expires: [] },
    readAt: now,
  };
  cache.rememberPanel(state(), reading);
  assert.deepEqual(cache.recent(state(), now), reading);
  assert.equal(cache.recent(state("b"), now), undefined);
  assert.equal(cache.recent(state(), later), undefined);
  const changed = state();
  changed.profiles[0].label = "renamed";
  assert.equal(cache.recent(changed, now), undefined);
  reading.week.reset = now - 1;
  cache.rememberPanel(state(), reading);
  assert.equal(cache.recent(state(), now), undefined);
  delete reading.week.reset;
  reading.cards!.expires = [now];
  cache.rememberPanel(state(), reading);
  assert.equal(cache.recent(state(), now), undefined);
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
