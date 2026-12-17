import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const source = JSON.parse(readFileSync("package.json", "utf8"));
const file = source.name + ".rayext";
const archive = "dist/" + file;
const unzip = (...args) => execFileSync("unzip", args, { encoding: "utf8" });

// Raycast embeds absolute build paths in source maps. Keep those out of release downloads.
if (
  unzip("-Z1", archive)
    .split("\n")
    .some((entry) => entry.endsWith(".map"))
) {
  execFileSync("zip", ["-qd", archive, "*.map"]);
}
unzip("-tq", archive);
const entries = unzip("-Z1", archive).trim().split("\n");
const manifest = JSON.parse(unzip("-p", archive, "package.json"));
assert.equal(manifest.name, source.name);
assert.equal(manifest.title, source.title);
assert.equal(manifest.version, source.version);
assert.deepEqual(
  manifest.commands.map(({ name }) => name),
  ["manage-accounts", "check-weekly"],
);
assert.equal(manifest.commands[1].interval, "4h");
assert.equal(manifest.commands[1].mode, "no-view");
assert(entries.includes("check-weekly.js"));
assert(entries.includes("assets/" + manifest.icon));
assert(entries.includes("manage-accounts.js"));
assert(!entries.includes("switch-account.js"));
assert(!entries.some((entry) => entry.endsWith(".map")));

function checksum(name) {
  const digest = createHash("sha256")
    .update(readFileSync(join("dist", name)))
    .digest("hex");
  writeFileSync(join("dist", name + ".sha256"), digest + "  " + name + "\n");
  console.log("Verified", name, manifest.version, digest);
}
checksum(file);

// Raycast's public Import Extension command accepts a directory of compiled files.
const folder = "Codex Profiles";
const zip = "Codex-Profiles.zip";
const destination = resolve("dist", zip);
const stage = mkdtempSync(join(tmpdir(), "codex-profiles-"));
try {
  // Raycast extracts dependencies shared between command entry points into node_modules.
  const shared = entries.filter((path) => path.startsWith("node_modules/") && !path.endsWith("/"));
  assert(shared.every((path) => !path.split("/").includes("..")));
  const files = ["package.json", "manage-accounts.js", "check-weekly.js", "assets/icon.png", ...shared];
  unzip(archive, ...files, "-d", join(stage, folder));
  rmSync(destination, { force: true });
  execFileSync("zip", ["-q", "-X", destination, ...files.map((name) => folder + "/" + name)], { cwd: stage });
  unzip("-tq", destination);
  for (const name of files) {
    const bytes = (path, entry) => execFileSync("unzip", ["-p", path, entry], { maxBuffer: 8 * 1024 * 1024 });
    assert.deepEqual(bytes(destination, folder + "/" + name), bytes(archive, name));
  }
  checksum(zip);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
