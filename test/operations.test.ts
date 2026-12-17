import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Host, setup, Snapshot, switchAccount, accountName, validateList } from "../src/operations";
import { checkRoute, exclusive, processNames } from "../src/mac";

function fixture(n = 2) {
  const calls: string[] = [];
  const ids = ["a", "b", "c", "d"].slice(0, n);
  let active = ids[0] ?? null;
  function list(): Snapshot {
    return {
      activeProfileId: active,
      profiles: ids.map((id) => ({
        id,
        label: "GPT-" + id.toUpperCase(),
        state: id === active ? "active" : "inactive",
      })),
    };
  }
  const host: Host = {
    async processes() {
      calls.push("ps");
      return [];
    },
    async guard() {
      calls.push("guard");
    },
    async list() {
      calls.push("list");
      return list();
    },
    async enroll(first) {
      calls.push("enroll");
      if (first) {
        active = "a";
        ids.push(active);
      } else ids.push(String.fromCharCode(97 + ids.length));
    },
    async switchTo(id) {
      calls.push("switch " + id);
      active = id;
    },
    async launch() {
      calls.push("open");
    },
  };
  return { host, calls, list };
}
test("A → B → A, verify the new profile before launching", async () => {
  const { host, calls } = fixture();
  assert.match(await switchAccount(host, "b", "a"), /GPT-B/);
  assert.deepEqual(calls, ["ps", "guard", "list", "guard", "ps", "switch b", "list", "guard", "open"]);
  assert.match(await switchAccount(host, "a", "b"), /GPT-A/);
});
test("desktop, VS Code, and other clients trigger an early stop", async () => {
  for (const file of [
    "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT",
    "/Users/test/.vscode/extensions/agent/bin/codex",
    "/usr/local/bin/codex",
  ]) {
    const { host, calls } = fixture();
    host.processes = async () => processNames(" 1 /sbin/launchd\n 99 " + file);
    await assert.rejects(switchAccount(host, "b", "a"), /未切换/);
    assert.deepEqual(calls, []);
  }
  assert.throws(() => processNames(""), /进程状态/);
  assert.deepEqual(
    processNames(
      " 1 /sbin/launchd\n 11 /Applications/ChatGPT.app/Contents/Frameworks/Codex Framework.framework/browser_crashpad_handler",
    ),
    [],
  );
});
test("process appears during account lookup", async () => {
  const { host, calls } = fixture();
  let times = 0;
  host.processes = async () => (times++ ? ["Codex"] : []);
  await assert.rejects(switchAccount(host, "b", "a"), /未切换/);
  assert(!calls.includes("switch b"));
});
test("select any target in a larger list, reject stale and active targets", async () => {
  const { host, calls } = fixture(4);
  await assert.rejects(switchAccount(host, "a", "a"), /已经/);
  await assert.rejects(switchAccount(host, "z", "a"), /目标/);
  await assert.rejects(switchAccount(host, "d", "b"), /已变化/);
  assert(!calls.some((c) => c.startsWith("switch")));
  assert.match(await switchAccount(host, "d", "a"), /GPT-D/);
  assert.match(await switchAccount(host, "b", "d"), /GPT-B/);
});
test("register and add multiple profiles without switching", async () => {
  const { host, calls, list } = fixture(0);
  const empty = list();
  await setup(host, empty, "GPT-A");
  await assert.rejects(setup(host, empty, "GPT-B"), /刷新/);
  for (const label of ["GPT-B", "GPT-C", "GPT-D"])
    assert.equal((await setup(host, list(), label)).activeProfileId, "a");
  assert.equal(calls.filter((c) => c === "enroll").length, 4);
  assert(!calls.some((c) => c.startsWith("switch")));
  for (const label of ["  ", "gpt-b", "--yes", "a", "x".repeat(65)])
    assert.throws(() => accountName(label, list().profiles));
  assert.equal(accountName("  个人 1 ", list().profiles), "个人 1");
});
test("route, provider, credential store and malformed config checks fail closed", () => {
  const off = '{"clientIntegrations":{"codex":false}}';
  checkRoute(off, "[features]\nmemories=true");
  for (const config of ["{}", '{"clientIntegrations":{"codex":true}}'])
    assert.throws(() => checkRoute(config, ""));
  for (const toml of [
    'openai_base_url="http://127.0.0.1:10100"',
    'model_provider="opencodex"',
    'profile="x"\n[profiles.x]\nmodel_provider="ocx"',
    'cli_auth_credentials_store="keyring"',
    "not-valid-toml",
  ])
    assert.throws(() => checkRoute(off, toml));
});
test("wrong directory and ambiguous identities fail closed", () => {
  const raw = { effectiveCodexHome: "/home", ...fixture().list() };
  assert.throws(() => validateList(raw, "/elsewhere"));
  assert.throws(() => validateList({ ...raw, activeProfileId: "b" }, "/home"));
  assert.throws(() => validateList({ ...raw, profiles: [raw.profiles[0], raw.profiles[0]] }, "/home"));
});
test("no launch or retry on failure or verification mismatch", async () => {
  for (const reject of [true, false]) {
    const { host, calls } = fixture();
    host.switchTo = async () => {
      calls.push("attempt");
      if (reject) throw Error("failure");
    };
    await assert.rejects(switchAccount(host, "b", "a"));
    assert.equal(calls.filter((c) => c === "attempt").length, 1);
    assert(!calls.includes("open"));
  }
});
test("post-switch guard failure prevents launch", async () => {
  const { host, calls } = fixture();
  let checks = 0;
  host.guard = async () => {
    if (++checks === 3) throw Error("route");
  };
  await assert.rejects(switchAccount(host, "b", "a"), /复核/);
  assert(!calls.includes("open"));
});
test("launch failure displays success with manual fallback", async () => {
  const { host } = fixture();
  host.launch = async () => {
    throw Error();
  };
  assert.match(await switchAccount(host, "b", "a"), /已切换到 GPT-B，.*手动/);
});
test(
  "macOS lock prevents concurrent switches and releases after an error",
  { skip: process.platform !== "darwin" },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "codex-account-test-"));
    try {
      await exclusive(dir, async () =>
        assert.rejects(
          exclusive(dir, async () => 1),
          /尚未结束/,
        ),
      );
      await assert.rejects(
        exclusive(dir, async () => {
          throw Error("test");
        }),
      );
      assert.equal(await exclusive(dir, async () => 3), 3);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
