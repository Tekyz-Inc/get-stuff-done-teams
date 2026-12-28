"use strict";
// The GSD-T 7 plugin: every hook runs from the plugin folder alone.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const PLUGIN = path.join(__dirname, "..", "plugin");
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kit-")));
const HOME = tmp();

function run(script, payload, args = [], cwd = HOME) {
  const r = spawnSync(process.execPath, [path.join(PLUGIN, script), ...args],
    { encoding: "utf8", input: JSON.stringify(payload || {}), cwd, env: { ...process.env, HOME } });
  return r;
}

function repo() {
  const dir = tmp();
  const git = (...a) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, encoding: "utf8" });
    assert.strictEqual(r.status, 0, r.stderr);
  };
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dir, "a.js"), "1\n");
  git("add", ".");
  git("commit", "-qm", "a");
  return { dir, git };
}

test("every hook command names a file that ships in the plugin", () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(PLUGIN, "hooks/hooks.json"), "utf8"));
  const cmds = Object.values(hooks).flat().flatMap((g) => g.hooks).map((h) => h.command);
  assert.strictEqual(cmds.length, 2);
  for (const c of cmds) {
    const rel = c.match(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^"]+)"/)[1];
    assert.ok(fs.existsSync(path.join(PLUGIN, rel)), rel);
  }
});

test("no fallback guard ships: it never caught a needless fallback, and the rule does the work", () => {
  const root = path.join(__dirname, "..", "plugin");
  assert.doesNotMatch(fs.readFileSync(path.join(root, "hooks/hooks.json"), "utf8"), /fallback/);
  assert.match(fs.readFileSync(path.join(root, "RULES.md"), "utf8"), /# No Hidden Fallbacks[\s\S]*Failing visibly does not mean stopping everything/);
});

test("the clock line carries the weekday, date, time and zone", () => {
  assert.match(run("scripts/clock.js").stdout.trim(), /^\[GSD-T NOW\] \w{3}: \w{3} \d{1,2}, \d{4} \d\d:\d\d:\d\d \S+$/);
});

test("the date guard and repeat guard are gone", () => {
  assert.doesNotMatch(fs.readFileSync(path.join(PLUGIN, "hooks/hooks.json"), "utf8"), /PreToolUse|PostToolUse|-guard/);
});

test("session start shows the user the time and the unpushed work, cut to eight lines; Claude gets it all", () => {
  const start = (dir) => {
    const r = run("scripts/session-start.js", null, [], dir);
    assert.strictEqual(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    return { user: out.systemMessage, claude: out.hookSpecificOutput.additionalContext };
  };
  const time = /^\w{3}: \w{3} \d{1,2}, \d{4} \d\d:\d\d:\d\d \S+/;
  const outside = start(tmp());
  assert.match(outside.user, new RegExp(time.source + "$"));
  const { dir, git } = repo();
  git("remote", "add", "origin", tmp());
  for (let i = 0; i < 10; i++) git("branch", `b${i}`);
  const inside = start(dir);
  assert.match(inside.user, time);
  assert.match(inside.user, /b0: 1 commit/);
  assert.match(inside.user, /and 3 more/);
  assert.doesNotMatch(inside.user, /main: 1 commit/);
  assert.match(inside.claude, /main: 1 commit/);
});

test("session start says so when the unpushed-work check itself fails", () => {
  const { dir } = repo();
  spawnSync("git", ["remote", "add", "origin", tmp()], { cwd: dir });
  fs.writeFileSync(path.join(dir, ".git", "packed-refs"), "garbage\n");
  assert.match(JSON.parse(run("scripts/session-start.js", null, [], dir).stdout).systemMessage, /unpushed-work check failed/);
});

test("a deleted file in another worktree is not unpushed work; a changed one is", () => {
  const { dir, git } = repo();
  const remote = tmp();
  spawnSync("git", ["init", "-q", "--bare", remote]);
  git("remote", "add", "origin", remote);
  git("push", "-q", "origin", "main");
  const wt = path.join(tmp(), "wt");
  git("worktree", "add", "-q", "--detach", wt);
  fs.rmSync(path.join(wt, "a.js"));
  assert.strictEqual(run("bin/unpushed-work", null, [], dir).stdout, "");
  fs.writeFileSync(path.join(wt, "a.js"), "2\n");
  assert.match(run("bin/unpushed-work", null, [], dir).stdout, /wt: 1 uncommitted/);
});

test("unpushed-work names what is only on this computer, and is silent once pushed", () => {
  const { dir, git } = repo();
  const remote = tmp();
  spawnSync("git", ["init", "-q", "--bare", remote]);
  assert.match(run("bin/unpushed-work", null, [], dir).stdout, /no remote/);
  git("remote", "add", "origin", remote);
  const before = run("bin/unpushed-work", null, [], dir);
  assert.strictEqual(before.status, 1, before.stderr);
  assert.match(before.stdout, /main: 1 commit/);
  git("push", "-q", "origin", "main");
  const after = run("bin/unpushed-work", null, [], dir);
  assert.strictEqual(after.status, 0, after.stderr);
  assert.strictEqual(after.stdout, "");
});

test("the rules and skills name no retired command", () => {
  const files = ["RULES.md", ...["architect", "red-team", "checkin", "demo-videos"].map((n) => `skills/${n}/SKILL.md`)];
  for (const f of files) {
    const text = fs.readFileSync(path.join(PLUGIN, f), "utf8");
    assert.doesNotMatch(text, /\/gsd-t-|\bgsd-t (?:graph|questions|worktrees|pick-worktree|pseudocode-style|update)\b|npm root/, f);
  }
});
