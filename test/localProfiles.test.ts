import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { identity, localProfiles } from "../src/localProfiles";
import { setup, switchAccount } from "../src/operations";
import { localReading, requestCodex } from "../src/codexClient";

function login(name: string, version = 1) {
  const claims = Buffer.from(JSON.stringify({ sub: name, email: name + "@example.invalid" })).toString(
    "base64url",
  );
  return JSON.stringify({
    auth_mode: "chatgpt",
    tokens: {
      id_token: "test." + claims + ".fake",
      account_id: "workspace",
      access_token: "fake",
      refresh_token: "revision-" + version,
    },
  });
}
async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "raycast-test-"));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const file = join(dir, "auth.json");
  const env = {
    stored: undefined as string | undefined,
    next: "B",
    busy: false,
    launched: 0,
    failSave: false,
  };
  const host = localProfiles({
    dir,
    storage: {
      async getItem() {
        return env.stored;
      },
      async setItem(_key, value) {
        if (env.failSave) throw Error("storage");
        env.stored = value;
      },
    },
    commit: (task) => task(),
    async guard() {},
    async launch() {
      env.launched++;
    },
    async processes() {
      return env.busy ? ["Codex"] : [];
    },
    async login(stage) {
      assert.notEqual(stage, dir);
      await writeFile(join(stage, "auth.json"), login(env.next));
    },
  });
  await writeFile(file, login("A"));
  const add = async (name: string) => setup(host, await host.list(), name);
  const select = async (name: string) =>
    switchAccount(host, identity(login(name)).id, (await host.list()).activeProfileId);
  return { host, env, file, dir, add, select };
}

test("independent setup, three accounts and refreshed login survive A → C → B → A", async (t) => {
  const { host, env, dir, file, add, select } = await fixture(t);
  await writeFile(join(dir, "config.toml"), "unchanged");
  await add("first");
  assert(!env.stored?.includes("refresh_token"));
  await add("second");
  env.next = "C";
  await add("third");
  assert.equal(await readFile(file, "utf8"), login("A"));
  await writeFile(file, login("A", 2));
  await select("C");
  assert.equal(await readFile(file, "utf8"), login("C"));
  await select("B");
  await select("A");
  assert.equal(await readFile(file, "utf8"), login("A", 2));
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(await readFile(join(dir, "config.toml"), "utf8"), "unchanged");
  assert.deepEqual((await readdir(dir)).sort(), ["auth.json", "config.toml"]);
  assert.equal(env.launched, 3);
  assert(!JSON.stringify(await host.list()).includes("token"));
});
test("busy client, failed backup and late process cannot replace the original login", async (t) => {
  const { host, env, file, dir, add, select } = await fixture(t);
  await add("first");
  await add("second");
  env.busy = true;
  await assert.rejects(select("B"), /未切换/);
  env.busy = false;
  env.failSave = true;
  await assert.rejects(select("B"), /storage/);
  env.failSave = false;
  const guard = host.guard;
  let checks = 0;
  host.guard = async () => {
    await guard();
    if (++checks === 2) env.busy = true;
  };
  await assert.rejects(select("B"), /未切换/);
  assert.equal(await readFile(file, "utf8"), login("A"));
  assert.deepEqual(await readdir(dir), ["auth.json"]);
  assert.equal(env.launched, 0);
});
test("reject duplicate login and preserve a new external identity", async (t) => {
  const { env, file, dir, add, select } = await fixture(t);
  await add("first");
  env.next = "A";
  await assert.rejects(add("other"), /已登记/);
  assert.deepEqual(await readdir(dir), ["auth.json"]);
  env.next = "B";
  await add("second");
  await writeFile(file, login("external"));
  await assert.rejects(select("B"), /已在插件外更换/);
  assert.equal(await readFile(file, "utf8"), login("external"));
});
test("reject symlinks, corrupt backups and API keys", async (t) => {
  const { file, dir, env, add, select } = await fixture(t);
  await add("first");
  await add("second");
  const entries = JSON.parse(env.stored!);
  entries[1].backup = login("C");
  env.stored = JSON.stringify(entries);
  await assert.rejects(select("B"), /未切换/);
  await rm(file);
  await symlink(join(dir, "missing"), file);
  await assert.rejects(select("B"), /ChatGPT/);
  assert.throws(() => identity('{"OPENAI_API_KEY":"example"}'), /ChatGPT/);
});
test("usage is scoped to the current workspace and only retains masked details", () => {
  const usage = {
    accountId: "a",
    rateLimits: {
      planType: "plus",
      primary: { usedPercent: 10, windowDurationMins: 300 },
      secondary: { usedPercent: 30, windowDurationMins: 10080, resetsAt: 1900000000 },
    },
    rateLimitResetCredits: {
      availableCount: 1,
      credits: [{ status: "available", expiresAt: 2000000000, id: "not-stored" }],
    },
  };
  const row = localReading(usage, { accountId: "a", email: "user@example.invalid" });
  assert.equal(row.week.used, 30);
  assert.equal(row.week.reset, 1900000000000);
  assert.equal(row.short.duration, 18000);
  assert.equal(row.email, "u***@example.invalid");
  assert.deepEqual(row.cards, { count: 1, expires: [2000000000000] });
  assert(!JSON.stringify(row).includes("not-stored"));
  assert.throws(() => localReading(usage, { accountId: "b" }));
});
test("stdio login validates browser origins and waits for matching completion", async (t) => {
  const { dir } = await fixture(t);
  const exe = join(dir, "fake-codex");
  for (const origin of ["auth.openai.com", "auth.openai.com.invalid"]) {
    await writeFile(
      exe,
      `#!/bin/sh
read init
echo '{"id":1,"result":{}}'
read notice
read request
echo '{"id":2,"result":{"loginId":"a","authUrl":"https://${origin}/login"}}'
echo '{"method":"account/login/completed","params":{"loginId":"other","success":false}}'
echo '{"method":"account/login/completed","params":{"loginId":"a","success":true}}'
`,
      { mode: 0o700 },
    );
    let opened = false;
    const call = requestCodex(exe, dir, {
      kind: "login",
      open: async () => {
        opened = true;
      },
    });
    if (origin === "auth.openai.com") {
      await call;
      assert(opened);
    } else {
      await assert.rejects(call, /登录未完成/);
      assert(!opened);
    }
  }
});

test("a canceled browser attempt removes its temporary login and allows an immediate retry", async (t) => {
  const { dir, env, file } = await fixture(t);
  const controller = new AbortController();
  let writes = 0;
  const host = localProfiles({
    dir,
    storage: {
      async getItem() {
        return env.stored;
      },
      async setItem(_key, value) {
        env.stored = value;
      },
    },
    async launch() {},
    async guard() {},
    async processes() {
      return [];
    },
    async commit(task) {
      writes++;
      await task();
    },
    async login(stage, signal) {
      assert.equal(writes, 1);
      await writeFile(join(stage, "auth.json"), login("B"));
      if (signal) controller.abort();
    },
  });
  await setup(host, await host.list(), "first");
  const before = await host.list();
  await assert.rejects(setup(host, before, "second", controller.signal), /已取消/);
  assert.deepEqual(await readdir(dir), ["auth.json"]);
  assert.equal(await readFile(file, "utf8"), login("A"));
  assert.deepEqual(await host.list(), before);
  assert.equal((await setup(host, before, "second")).profiles.length, 2);
  assert.equal(writes, 2);
});

test("a late login cannot overwrite an account added during browser authorization", async (t) => {
  const { dir, env, host, add } = await fixture(t);
  await add("first");
  const delayed = localProfiles({
    dir,
    storage: {
      async getItem() {
        return env.stored;
      },
      async setItem(_key, value) {
        env.stored = value;
      },
    },
    async launch() {},
    async guard() {},
    async processes() {
      return [];
    },
    commit: (task) => task(),
    async login(stage) {
      await add("newer");
      await writeFile(join(stage, "auth.json"), login("C"));
    },
  });
  await assert.rejects(setup(delayed, await host.list(), "older"), /账号列表已变化/);
  assert.deepEqual(
    (await host.list()).profiles.map((p) => p.label),
    ["first", "newer"],
  );
  assert.deepEqual(await readdir(dir), ["auth.json"]);
});

test(
  "login cancellation interrupts a missing callback even if opening the URL never resolves",
  { timeout: 5000 },
  async (t) => {
    const { dir } = await fixture(t);
    const exe = join(dir, "fake-codex");
    await writeFile(
      exe,
      `#!/bin/sh
read init
echo '{"id":1,"result":{}}'
read notice
read request
echo '{"id":2,"result":{"loginId":"a","authUrl":"https://auth.openai.com/login"}}'
read pending
`,
      { mode: 0o700 },
    );
    for (let i = 0; i < 2; i++) {
      const controller = new AbortController();
      await assert.rejects(
        requestCodex(exe, dir, {
          kind: "login",
          signal: controller.signal,
          open: async () => {
            controller.abort();
            return new Promise(() => {});
          },
        }),
        /已取消/,
      );
    }
  },
);

test("backup usage uses only an ephemeral access token and leaves both logins intact", async (t) => {
  const { dir, file, env, host, add } = await fixture(t);
  await add("first");
  await add("second");
  const saved = env.stored;
  const exe = join(dir, "quota");
  await writeFile(
    exe,
    `#!/bin/sh
case "$3" in *ephemeral*) ;; *) exit 1;; esac
test ! -e "$CODEX_HOME/auth.json" || exit 2
read init
echo '{"id":1,"result":{"codexHome":"'$CODEX_HOME'"}}'
read notice
read request
case "$request" in *refresh_token*|*revision-*|*id_token*) exit 3;; *chatgptAuthTokens*fake*workspace*) ;; *) exit 4;; esac
echo '{"id":2,"result":{"type":"chatgptAuthTokens"}}'
read usage
case "$usage" in *account/rateLimits/read*) ;; *) exit 5;; esac
echo '{"id":3,"result":{"accountId":"workspace","rateLimits":{"secondary":{"windowDurationMins":10080,"usedPercent":41}},"rateLimitResetCredits":{"availableCount":1}}}'
`,
    { mode: 0o700 },
  );
  const read = () =>
    host.readUsage(exe, identity(login("B")).id, identity(login("A")).id, new AbortController().signal);
  const result = await read();
  assert.equal(result.email, "B***@example.invalid");
  assert.equal(result.week.used, 41);
  assert.equal(result.cards?.count, 1);
  assert.equal(JSON.stringify(result).includes("fake"), false);
  const script = await readFile(exe, "utf8");
  await writeFile(exe, script.replace('"accountId":"workspace"', '"accountId":"other"'));
  await assert.rejects(read());
  await writeFile(
    exe,
    script.replace('"id":3,"result"', '"id":3,"method":"account/chatgptAuthTokens/refresh","result"'),
  );
  await assert.rejects(read(), /备用登录需更新/);
  assert.equal(env.stored, saved);
  assert.equal(await readFile(file, "utf8"), login("A"));
  assert.deepEqual((await readdir(dir)).sort(), ["auth.json", "quota"]);
  env.stored = saved!.replace(JSON.stringify(login("B")), JSON.stringify(login("C")));
  await assert.rejects(read(), /缺少匹配/);
});
