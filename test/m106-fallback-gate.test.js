"use strict";

/**
 * M106 — Fallback Gate tests.
 *
 * The two acceptance cases come from real damage:
 *   - Marla:  an author lookup failed, so the code substituted the last known
 *             seller. Posts were recorded as written by someone who never
 *             wrote them.
 *   - PayPal: one of five line items failed, so the code traced it and created
 *             the invoice with four. A real invoice, wrong amount, sent out.
 *
 * If either escapes detection, the gate is worthless.
 */

const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawnSync } = require("child_process");

const DETECT = path.join(__dirname, "..", "bin", "gsd-t-fallback-detect.cjs");
const GUARD = path.join(__dirname, "..", "scripts", "gsd-t-fallback-guard.js");

function tmpProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "m106-"));
  return dir;
}

function detect(source, file, projectDir) {
  const r = spawnSync(process.execPath,
    [DETECT, "--text", source, "--file", file, "--project", projectDir, "--json"],
    { encoding: "utf8" });
  return JSON.parse(r.stdout);
}

function guard(payload) {
  const r = spawnSync(process.execPath, [GUARD],
    { encoding: "utf8", input: JSON.stringify(payload) });
  if (!r.stdout.trim()) return { decision: "allow" };
  const o = JSON.parse(r.stdout);
  return { decision: o.hookSpecificOutput.permissionDecision, reason: o.hookSpecificOutput.permissionDecisionReason };
}

test("ACCEPTANCE: the Marla substitution is caught", () => {
  const dir = tmpProject();
  const src = `function resolveAuthor(post) {
  const author = findAuthorInHeader(post);
  if (!author) {
    return lastKnownSeller;
  }
  return author;
}`;
  const r = detect(src, path.join(dir, "author.js"), dir);
  assert.strictEqual(r.ok, false, "a substituted author must be caught");
  assert.strictEqual(r.unapproved, 1);
  assert.strictEqual(r.findings[0].rule, "substituted-value");
});

test("ACCEPTANCE: the PayPal partial invoice is caught", () => {
  const dir = tmpProject();
  const src = `async function createInvoice(items) {
  const created = [];
  for (const item of items) {
    try {
      created.push(await api.addLineItem(item));
    } catch (e) {
      trace.warn('line item failed', item.id);
    }
  }
  return api.finalize(created);
}`;
  const r = detect(src, path.join(dir, "invoice.js"), dir);
  assert.strictEqual(r.ok, false, "tracing a failure then continuing must be caught");
  assert.ok(r.findings.some((f) => f.rule === "trace-then-continue"));
});

test("a halt is not a fallback", () => {
  const dir = tmpProject();
  const src = `function resolveAuthor(post) {
  const author = findAuthorInHeader(post);
  if (!author) {
    throw new Error('author not found');
  }
  return author;
}`;
  assert.strictEqual(detect(src, path.join(dir, "a.js"), dir).ok, true);
});

test("returning nothing is a halt, not a substitution", () => {
  const dir = tmpProject();
  const src = `function f(post) {
  const a = lookup(post);
  if (!a) { return null; }
  return a;
}`;
  assert.strictEqual(detect(src, path.join(dir, "a.js"), dir).ok, true);
});

test("every shape of the substitution is caught", () => {
  const dir = tmpProject();
  const shapes = [
    `function a(p){ const x=find(p); if(!x){ return lastSeller; } return x; }`,
    `function b(p){ let x=find(p); if(x===null){ x=defaultSeller; } return x; }`,
    `function c(p){ return find(p) || lastKnownSeller; }`,
  ];
  for (const src of shapes) {
    assert.strictEqual(detect(src, path.join(dir, "x.js"), dir).ok, false, `missed: ${src}`);
  }
});

test("reading an optional setting is not a fallback", () => {
  const dir = tmpProject();
  const src = `function f(opts){ const dir = opts.projectDir || '.'; return dir; }`;
  assert.strictEqual(detect(src, path.join(dir, "a.js"), dir).ok, true,
    "an absent option is not a failure — flagging it would train bypassing");
});

test("a plan that describes a fallback is caught", () => {
  const dir = tmpProject();
  const plan = path.join(dir, "plan.md");
  fs.writeFileSync(plan, "# Plan\nFetch the author.\nIf it fails, we default to the last known seller.\n");
  const r = spawnSync(process.execPath, [DETECT, "--plan", plan, "--project", dir, "--json"], { encoding: "utf8" });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.ok, false, "a fallback buried in a plan must surface before approval");
});

test("an approved fallback passes", () => {
  const dir = tmpProject();
  fs.mkdirSync(path.join(dir, ".gsd-t"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".gsd-t", "fallbacks.json"), JSON.stringify([{
    id: "author", location: "author.js#resolveAuthor", rule: "substituted-value",
    whatFails: "x", howLikely: "x", whyNotHalt: "x", whatItDoesInstead: "x", approvedBy: "david",
  }]));
  const src = `function resolveAuthor(p){ const a=find(p); if(!a){ return lastSeller; } return a; }`;
  const r = detect(src, path.join(dir, "author.js"), dir);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.approved, 1);
});

test("an unreadable approval file HALTS — it never passes", () => {
  const dir = tmpProject();
  fs.mkdirSync(path.join(dir, ".gsd-t"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".gsd-t", "fallbacks.json"), "{ broken");
  const src = `function f(p){ const a=find(p); if(!a){ return b; } return a; }`;
  const r = detect(src, path.join(dir, "a.js"), dir);
  assert.strictEqual(r.exitCode, 64);
  assert.ok(r.halt, "an undecidable check must halt, never report clean");
});

test("the baseline is seeded once and never re-seeded", () => {
  const dir = tmpProject();
  fs.writeFileSync(path.join(dir, "a.js"), `function f(p){ const a=find(p); if(!a){ return b; } return a; }`);
  const first = spawnSync(process.execPath, [DETECT, "--scan", "--baseline", "--project", dir, "--json"], { encoding: "utf8" });
  assert.strictEqual(JSON.parse(first.stdout).ok, true);
  const second = spawnSync(process.execPath, [DETECT, "--scan", "--baseline", "--project", dir, "--json"], { encoding: "utf8" });
  const out = JSON.parse(second.stdout);
  assert.strictEqual(out.exitCode, 64, "re-seeding would let a new fallback hide behind the baseline");
});

test("HOOK: a write adding the Marla fallback is denied", () => {
  const dir = tmpProject();
  const d = guard({
    tool_name: "Write", cwd: dir,
    tool_input: {
      file_path: path.join(dir, "src", "author.js"),
      content: `function r(p){ const a=find(p); if(!a){ return lastSeller; } return a; }`,
    },
  });
  assert.strictEqual(d.decision, "deny");
  assert.match(d.reason, /no proof it is needed/);
  assert.match(d.reason, /Remove it/);
});

test("HOOK: the halt version is allowed", () => {
  const dir = tmpProject();
  const d = guard({
    tool_name: "Write", cwd: dir,
    tool_input: {
      file_path: path.join(dir, "src", "author.js"),
      content: `function r(p){ const a=find(p); if(!a){ throw new Error('no author'); } return a; }`,
    },
  });
  assert.strictEqual(d.decision, "allow");
});

test("HOOK: test files are exempt", () => {
  const dir = tmpProject();
  const d = guard({
    tool_name: "Write", cwd: dir,
    tool_input: {
      file_path: path.join(dir, "test", "a.test.js"),
      content: `try { setup(); } catch (e) { return []; }`,
    },
  });
  assert.strictEqual(d.decision, "allow");
});

test("HOOK: a switched-off project is allowed", () => {
  const dir = tmpProject();
  fs.mkdirSync(path.join(dir, ".gsd-t"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".gsd-t", "fallback-gate.json"), JSON.stringify({ enabled: false }));
  const d = guard({
    tool_name: "Write", cwd: dir,
    tool_input: {
      file_path: path.join(dir, "src", "a.js"),
      content: `function r(p){ const a=find(p); if(!a){ return lastSeller; } return a; }`,
    },
  });
  assert.strictEqual(d.decision, "allow");
});

// ── Git-ignored files are not the project's code (TimeTracking, 2026-09-03) ──
// The gate flagged GSD-T's freshly-synced bin/*.cjs checker — git-ignored,
// GSD-T's own code — as the project's fallbacks. In a git repo only tracked +
// untracked-not-ignored files are scanned; outside git nothing is filtered and
// the envelope says so.

function gitProject(files, gitignore) {
  const dir = tmpProject();
  spawnSync("git", ["init", "-q"], { cwd: dir });
  if (gitignore) fs.writeFileSync(path.join(dir, ".gitignore"), gitignore);
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  return dir;
}
const FALLBACK_SRC = "function f(){ try { risky(); } catch (e) { console.log('ignored'); } }\n";

test("--scan skips git-ignored files and reports how many it skipped", () => {
  const dir = gitProject({ "bin/gsd-t-synced-tool.cjs": FALLBACK_SRC, "src/app.js": "export const a = 1;\n" }, "bin/*.cjs\n");
  const r = spawnSync(process.execPath, [DETECT, "--scan", "--project", dir], { encoding: "utf8" });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.gitSourceFilter, true);
  assert.strictEqual(out.skippedIgnored, 1);
  assert.ok(!out.findings.some((f) => /gsd-t-synced-tool/.test(f.file)), "the ignored tool is not the project's finding");
});

test("--scan still finds the same fallback when the file is NOT ignored (negative)", () => {
  const dir = gitProject({ "bin/gsd-t-synced-tool.cjs": FALLBACK_SRC }, "");
  const r = spawnSync(process.execPath, [DETECT, "--scan", "--project", dir], { encoding: "utf8" });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.skippedIgnored, 0);
  assert.ok(out.findings.some((f) => /gsd-t-synced-tool/.test(f.file)), "an un-ignored file is scanned");
});

test("--scan outside a git repo filters nothing and says so", () => {
  const dir = tmpProject();
  fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
  fs.writeFileSync(path.join(dir, "bin", "x.cjs"), FALLBACK_SRC);
  const r = spawnSync(process.execPath, [DETECT, "--scan", "--project", dir], { encoding: "utf8" });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.gitSourceFilter, false);
  assert.ok(out.findings.some((f) => /x\.cjs/.test(f.file)));
});

// ── Suspect until proven (David, 2026-12-21): a fallback is removed, in code and
// in plans, unless Claude can show the failure really happened. ──────────────

const MARLA = `function resolveAuthor(p){ const a=find(p); if(!a){ return lastSeller; } return a; }`;

function confirmed(dir, over = {}) {
  fs.mkdirSync(path.join(dir, ".gsd-t"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".gsd-t", "fallbacks.json"), JSON.stringify([{
    id: "author", location: "author.js#resolveAuthor",
    whatFails: "x", whyNotHalt: "x", whatItDoesInstead: "x", approvedBy: "claude",
    evidence: { file: "logs/app.log", quote: "author lookup timed out" }, ...over,
  }]));
}
function put(dir, rel, body) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), body);
}

test("Claude's own confirmation counts when the evidence words are really there", () => {
  const dir = tmpProject();
  put(dir, "logs/app.log", "12:01 ERROR author   lookup\ntimed out (vendor API)\n");
  confirmed(dir);
  assert.strictEqual(detect(MARLA, path.join(dir, "author.js"), dir).ok, true);
});

test("Claude's own confirmation is refused without real evidence", () => {
  const quote = "author lookup timed out";
  const cases = [
    [{ evidence: undefined }, /it needs "evidence"/],
    [{ evidence: { file: "logs/none.log", quote } }, /not found/],
    [{ evidence: { file: "logs/app.log", quote: "words that are absent" } }, /not in logs/],
    [{ evidence: { file: "logs/app.log", quote: "author" } }, /under 3 words/],
    [{ evidence: { file: ".gsd-t/progress.md", quote } }, /plan, note or code/],
    [{ evidence: { file: "docs/upload-plan.md", quote } }, /plan, note or code/],
    [{ evidence: { file: "src/a.js", quote } }, /plan, note or code/],
    [{ location: "author.js" }, /must name the function/],
  ];
  for (const [over, why] of cases) {
    const dir = tmpProject();
    for (const f of ["logs/app.log", ".gsd-t/progress.md", "docs/upload-plan.md", "src/a.js"]) {
      put(dir, f, f === "logs/app.log" && over.evidence && over.evidence.quote.includes("absent") ? "nothing" : quote);
    }
    confirmed(dir, over);
    const r = detect(MARLA, path.join(dir, "author.js"), dir);
    assert.strictEqual(r.ok, false, JSON.stringify(over));
    assert.match(r.findings[0].rejected, why);
  }
});

function planWrite(dir, rel, content, tool = "Write", old) {
  const file_path = path.join(dir, rel);
  return guard({ tool_name: tool, cwd: dir, tool_input: tool === "Write" ? { file_path, content } : { file_path, old_string: old, new_string: content } });
}

test("HOOK: a fallback written into a plan is denied", () => {
  const dir = tmpProject();
  for (const rel of [".gsd-t/pseudocode/PseudoCode-Upload.md", "docs/requirements.md", "docs/stage-plans/upload.md"]) {
    for (const line of ["If the upload fails, use the last saved copy.", "The page falls back to the cached list.", "Fallbacks: the cached list", "If not found fall back to the cache."]) {
      assert.strictEqual(planWrite(dir, rel, `# Upload\n${line}\n`).decision, "deny", `${rel}: ${line}`);
    }
  }
});

test("HOOK: a plan that says there is no fallback, or sets an ordinary default, is allowed", () => {
  const dir = tmpProject();
  const text = "# Upload\nFallbacks: none\n## Fallbacks\nNo silent fallback here. The page never falls back to a cache.\nIt does not fall back.\nThe list defaults to this week.\nThe old fallback is removed.\n";
  assert.strictEqual(planWrite(dir, ".gsd-t/pseudocode/PseudoCode-Upload.md", text).decision, "allow");
});

test("HOOK: other documents, and a branch folder named like a plan, are not plans", () => {
  const root = tmpProject();
  assert.strictEqual(planWrite(root, "docs/airplane-explanation.md", "It falls back to the cache.\n").decision, "allow");
  const dir = path.join(root, "plan-x");
  fs.mkdirSync(dir);
  assert.strictEqual(planWrite(dir, "README.md", "It falls back to the cache.\n").decision, "allow");
});

test("HOOK: an edit that only carries an existing plan line along is allowed; a new one is not", () => {
  const dir = tmpProject();
  const rel = "docs/requirements.md";
  const line = "It falls back to the cache.";
  assert.strictEqual(planWrite(dir, rel, `${line}\nMore.`, "Edit", line).decision, "allow");
  assert.strictEqual(planWrite(dir, rel, `${line}\nThen it falls back to disk.`, "Edit", line).decision, "deny");
});

test("clearing one plan line does not clear the rest of the plan", () => {
  const dir = tmpProject();
  put(dir, "logs/app.log", "author lookup timed out");
  confirmed(dir, { location: "docs/plan.md", planText: "falls back to the cache" });
  const p = path.join(dir, "docs/plan.md");
  assert.strictEqual(detect("It falls back to the cache.\n", p, dir).ok, true);
  assert.strictEqual(detect("It falls back to the cache.\nIt falls back to disk.\n", p, dir).unapproved, 1);
});

test("yes/no logic and sort order are not fallbacks (from the Nov-Dec 2026 audit)", () => {
  const dir = tmpProject();
  for (const src of [
    "const a = q.has('open') || q.get('new') === '1'",
    "if (!usable(el) || el.disabled) next()",
    "const m = locked || !duplicable(b) || onDuplicate === undefined",
    "rows.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)",
    "rows.sort((x, y) => place(x) - place(y) || studentOf(x).localeCompare(studentOf(y)))",
    "const c = text(html) !== text(old) || name !== t.name",
    "if (byTrigger(r) || everyLiveRun()) start()",
  ]) assert.strictEqual(detect(src, path.join(dir, "a.js"), dir).ok, true, src);
});

test("a stand-in value is still caught (negative control for the rule above)", () => {
  const dir = tmpProject();
  for (const src of [
    "const own = getProp(PROP.ownAddress) || ''",
    "const wait = r.headers.get('retry-after') || 3",
    "const models = SOLO_MODELS.get(p.id) ?? [sample('Cessna 172S')]",
    "const pick = (p) => find(p) || lastSeller",
    "if (x) { y = find(p) || lastSeller }",
    "save(find(p) || lastSeller)",
  ]) assert.strictEqual(detect(src, path.join(dir, "a.js"), dir).ok, false, src);
});

test("absence passed on, a first-use cache and a reported error are not fallbacks", () => {
  const dir = tmpProject();
  for (const src of [
    "const p = personById(e.pilot) ?? null",
    "byPerson.set(id, [...(byPerson.get(id) ?? []), e])",
    "function f(r){ let m = views.get(r); if (!m) { m = new Map(); views.set(r, m) } return m }",
    "try { go() } catch (e) { out.push({ step, error: String(e) }) }",
  ]) assert.strictEqual(detect(src, path.join(dir, "a.js"), dir).ok, true, src);
  for (const src of [
    "const list = loadItems(id) ?? []",
    "try { go() } catch (e) { out.push(lastItem) }",
    "function f(r){ let m = find(r); if (!m) { m = defaultSeller } return m }",
  ]) assert.strictEqual(detect(src, path.join(dir, "a.js"), dir).ok, false, src);
});

test("HOOK: Claude's scratchpad is exempt", () => {
  const dir = tmpProject();
  const content = "const wait = headers.get('retry-after') || 3";
  const at = (rel) => guard({ tool_name: "Write", cwd: dir, tool_input: { file_path: path.join(dir, rel), content } }).decision;
  assert.strictEqual(at("scratchpad/probe.mjs"), "allow");
  assert.strictEqual(at("src/probe.mjs"), "deny");
});

test("a retry that throws on its last attempt is a halt; one that just runs out is not", () => {
  const dir = tmpProject();
  const loop = (last) => `async function f(){ for (let attempt = 1; attempt <= 3; attempt++) { try { return await go() } catch (e) { ${last} } }\n use(oldRate) }`;
  assert.strictEqual(detect(loop("if (attempt === 3) { throw new Error('down', { cause: e }) }"), path.join(dir, "a.js"), dir).ok, true);
  assert.strictEqual(detect(loop("wait()"), path.join(dir, "a.js"), dir).ok, false);
});

test("finished work with its failure reported beside it is not a fallback", () => {
  const dir = tmpProject();
  const ok = (body) => detect(`async function f(){ ${body} }`, path.join(dir, "a.js"), dir).ok;
  assert.strictEqual(ok("let emailError = null; try { await send(x) } catch (e) { emailError = e }\n return { order, emailError }"), true);
  assert.strictEqual(ok("try { await send(x) } catch (error) { return { order, emailError: error.message } }"), true);
  assert.strictEqual(ok("for (const r of rows) { try { await put(r) } catch (e) { failed.push({ row: r.n, reason: e.message }) } }\n return { failed }"), true);
  assert.strictEqual(ok("try { await save(req) } catch (err) { if (err.code === 'EEXIST') { return reply(res, 409, body) }\n reply(res, 500, body) }"), true);
  assert.strictEqual(ok("try { return await load() } catch (e) { state.error = e; return DEFAULTS }"), false);
  assert.strictEqual(ok("let lastError; try { rate = await go() } catch (err) { lastError = err }\n return stale"), false);
});

test("a plan may name the fallback record without that counting as a fallback", () => {
  const dir = tmpProject();
  const plan = path.join(dir, "docs", "plan.md");
  assert.strictEqual(detect("Record it in `.gsd-t/fallbacks.json` when the sender is built.", plan, dir).ok, true);
  assert.strictEqual(detect("If the lookup fails, use the last seller (`.gsd-t/fallbacks.json`).", plan, dir).ok, false);
});
