"use strict";
// The GSD-T 7 plugin: every hook runs from the plugin folder alone, and the
// repeat-guard bugs found in the Dec 2026 audit stay fixed.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const PLUGIN = path.join(__dirname, "..", "plugin");
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kit-")));
const HOME = tmp(); // the guard keeps its run records under the home folder

function run(script, payload, args = [], cwd = HOME) {
  const r = spawnSync(process.execPath, [path.join(PLUGIN, script), ...args],
    { encoding: "utf8", input: JSON.stringify(payload || {}), cwd, env: { ...process.env, HOME } });
  return { ...r, denied: /"permissionDecision":"deny"/.test(r.stdout) };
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
  assert.ok(cmds.length >= 7);
  for (const c of cmds) {
    const rel = c.match(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^"]+)"/)[1];
    assert.ok(fs.existsSync(path.join(PLUGIN, rel)), rel);
  }
});

test("fallback guard denies code and plans, and allows a halt, with no project copy of the detector", () => {
  const cwd = tmp();
  const write = (rel, content) => run("scripts/fallback-guard.js",
    { tool_name: "Write", cwd, tool_input: { file_path: path.join(cwd, rel), content } }).denied;
  assert.strictEqual(write("src/a.js", "const w = headers.get('retry-after') || 3"), true);
  assert.strictEqual(write("docs/plan.md", "If the lookup fails, use the last seller."), true);
  assert.strictEqual(write("src/a.js", "if (!found) throw new Error('no author')"), false);
});

test("the clock line is one the date guard accepts", () => {
  const cwd = tmp();
  const line = run("scripts/clock.js").stdout.trim();
  assert.match(line, /^\[GSD-T NOW\] \w{3}: \w{3} \d{1,2}, \d{4} \d\d:\d\d:\d\d \S+$/);
  const r = run("scripts/date-guard.js", { tool_name: "Write", cwd, tool_input: { file_path: path.join(cwd, "n.md"), content: line } });
  assert.strictEqual(r.status, 0, r.stderr);
});

test("a long foreground wait is blocked; Monitor, the background and text in a heredoc are not", () => {
  const loop = "until grep -q done log; do sleep 5; done";
  const wait = (command, extra) => run("scripts/repeat-guard.js",
    { tool_name: "Bash", cwd: HOME, tool_input: { command, ...extra } }).denied;
  assert.strictEqual(wait(loop), true);
  assert.strictEqual(wait(loop, { timeout_ms: 1800000 }), false);
  assert.strictEqual(wait(loop, { run_in_background: true }), false);
  assert.strictEqual(wait(`cat > t.sh <<'E'\n${loop}\nE\nls`), false);
  assert.strictEqual(wait(`cat > t.txt <<'E'\nhello\nE\n${loop}`), true);
  assert.strictEqual(wait(`bash <<'E'\n${loop}\nE`), true);
});

test("a failed Playwright run is not repeated unchanged, unless something ran first or a file changed", () => {
  const { dir } = repo();
  const command = "npx playwright test a.spec.ts";
  const call = (c) => ({ tool_name: "Bash", cwd: dir, tool_input: { command: c } });
  const rec = run("scripts/repeat-guard.js", { ...call(command), tool_response: { stdout: "  1 failed\n" } }, ["--record"]);
  assert.strictEqual(rec.status, 0, rec.stderr);
  const denied = (c) => run("scripts/repeat-guard.js", call(c)).denied;
  assert.strictEqual(denied(command), true);
  assert.strictEqual(denied(`cd ${dir} && export A=1 && ${command}`), true);
  assert.strictEqual(denied(`python3 fix.py && ${command}`), false);
  assert.strictEqual(denied(`echo 2 > a.js && ${command}`), false);
  fs.writeFileSync(path.join(dir, "a.js"), "2\n");
  assert.strictEqual(denied(command), false);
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
  assert.strictEqual(run("bin/unpushed-work", null, ["--warn"], dir).status, 0);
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
