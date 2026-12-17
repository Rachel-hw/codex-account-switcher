import assert from "node:assert/strict";
import { test } from "node:test";
import { countdown, dashboard, timestamp, masked, remaining } from "../src/quota";
import { localReading } from "../src/codexClient";
import { Snapshot } from "../src/operations";

const profiles = (id: string): Snapshot => ({
  activeProfileId: id,
  profiles: ["a", "b", "c"].map((key) => ({
    id: key,
    label: key,
    state: key === id ? "active" : "inactive",
  })),
});
const reading = (usedPercent: number) =>
  localReading(
    {
      rateLimits: {
        secondary: {
          windowDurationMins: 10080,
          usedPercent,
          resetsAt: 1900000000,
        },
      },
    },
    { accountId: "a", email: "example@example.invalid" },
  );
test("percentages use remaining capacity and handle 0 and seconds or ms", () => {
  assert.equal(remaining(reading(22).week, 0), 78);
  assert.equal(remaining(reading(0).week, 0), 100);
  assert.equal(timestamp(1900000000000), reading(22).week.reset);
  assert.equal(remaining({ used: 105 }), 0);
  assert.equal(remaining({}), undefined);
  assert.equal(remaining({ used: 0, reset: 1000 }, 1000), undefined);
  assert.equal(countdown(61000, 1000), "1 分钟");
  assert.equal(masked("example@example.invalid"), "e***@example.invalid");
});
test("each login receives its own usage, with snapshots retained across switches", () => {
  const first = dashboard(profiles("a"), { a: reading(22), c: reading(75) }, {});
  assert.equal(first.views.a.source, "current");
  assert.equal(first.views.b, undefined);
  const second = dashboard(profiles("b"), { b: reading(45) }, first.history);
  assert.equal(second.views.a.source, "cached");
  assert.equal(second.views.b.data.week.used, 45);
  const back = dashboard(profiles("a"), {}, second.history);
  assert.equal(back.views.a.source, "cached");
  assert.equal(back.views.a.data.week.used, 22);
  assert.equal(back.views.b.source, "cached");
  assert.equal(first.views.c.source, "current");
  assert.equal(back.views.c.data.week.used, 75);
});
test("unregistered history is discarded and hidden", () => {
  const board = dashboard(profiles("a"), {}, { previous: { data: reading(1) } });
  assert.equal(board.views.previous, undefined);
  assert.equal(board.history.previous, undefined);
});
test("only available reset credits contribute expiration times", () => {
  const data = localReading(
    {
      rateLimits: {},
      rateLimitResetCredits: {
        availableCount: 2,
        credits: [
          { status: "available", expiresAt: 2200000000 },
          { status: "redeemed", expiresAt: 2000000000 },
          { status: "available", expiresAt: 2100000000 },
        ],
      },
    },
    { accountId: "test" },
  );
  assert.deepEqual(data.cards, {
    count: 2,
    expires: [2100000000000, 2200000000000],
  });
});
test("missing or invalid quota is not treated as full capacity", () => {
  const data = localReading(
    { rateLimits: { primary: { usedPercent: -1, windowDurationMins: 300 } } },
    { accountId: "test" },
  );
  assert.equal(remaining(data.short), undefined);
  assert.equal(remaining(data.week), undefined);
  assert.equal(data.cards, undefined);
});
test("monthly and weekly windows are identified by duration and not position", () => {
  const data = localReading(
    {
      rateLimits: {
        primary: { usedPercent: 1, windowDurationMins: 10080 },
        secondary: { usedPercent: 25, windowDurationMins: 43200 },
      },
    },
    { accountId: "test" },
  );
  assert.equal(remaining(data.week), 99);
  assert.equal(remaining(data.month), 75);
});
