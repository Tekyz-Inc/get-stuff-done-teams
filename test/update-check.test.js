"use strict";
// The session-start update check. Its registry lookup once carried a syntax
// error: every lookup failed unseen and the banner said CURRENT regardless.
const { test } = require("node:test");
const assert = require("node:assert");
const vm = require("node:vm");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SCRIPT = path.join(__dirname, "..", "scripts", "gsd-t-update-check.js");
const { FETCH_SCRIPT, isNewer } = require(SCRIPT);

test("update check: the registry lookup script is valid JavaScript", () => {
  assert.doesNotThrow(() => new vm.Script(FETCH_SCRIPT));
});

test("update check: isNewer compares by number, not text", () => {
  assert.strictEqual(isNewer("6.10.10", "6.9.10"), true);
  assert.strictEqual(isNewer("6.5.10", "6.5.10"), false);
  assert.strictEqual(isNewer("6.5.10", "6.7.10"), false);
});

// Runs the hook with a home folder of its own and a preload that makes every
// child process fail to start, so the lookup cannot succeed.
function runWithBrokenLookup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "gsdt-upd-"));
  fs.mkdirSync(path.join(home, ".claude"));
  fs.writeFileSync(path.join(home, ".claude", ".gsd-t-version"), "6.5.10\n");
  const preload = path.join(home, "preload.cjs");
  fs.writeFileSync(preload,
    "const cp=require('child_process');" +
    "cp.spawnSync=()=>({error:new Error('lookup blocked by test'),status:null,stdout:'',stderr:''});");
  const r = spawnSync(process.execPath, ["-r", preload, SCRIPT], {
    encoding: "utf8", cwd: home, env: { ...process.env, HOME: home, USERPROFILE: home },
  });
  fs.rmSync(home, { recursive: true });
  return r;
}

test("update check: a failed lookup is reported, never shown as CURRENT", () => {
  const r = runWithBrokenLookup();
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /UPDATE CHECK FAILED \(lookup blocked by test\)/);
  assert.doesNotMatch(r.stdout, /CURRENT/);
});
