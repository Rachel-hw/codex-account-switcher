import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const source = JSON.parse(readFileSync("package.json", "utf8"));
const file = source.name + ".rayext";
const archive = "dist/" + file;
const unzip = (...args) => execFileSync("unzip", args, { encoding: "utf8" });

// Raycast embeds absolute build paths in source maps. Keep those out of release downloads.
if (unzip("-Z1", archive).split("\n").some((entry) => entry.endsWith(".map"))) {
  execFileSync("zip", ["-qd", archive, "*.map"]);
}
unzip("-tq", archive);
const entries = unzip("-Z1", archive).trim().split("\n");
const manifest = JSON.parse(unzip("-p", archive, "package.json"));
assert.equal(manifest.name, source.name);
assert.equal(manifest.version, source.version);
assert.deepEqual(manifest.commands.map(({ name }) => name), ["manage-accounts"]);
assert(entries.includes("assets/" + manifest.icon));
assert(entries.includes("manage-accounts.js"));
assert(!entries.includes("switch-account.js"));
assert(!entries.some((entry) => entry.endsWith(".map")));

// Release downloads keep a stable filename so the latest-release link stays valid.
const digest = createHash("sha256").update(readFileSync(archive)).digest("hex");
writeFileSync(archive + ".sha256", digest + "  " + file + "\n");
console.log("Verified", file, manifest.version, digest);
