"use strict";

// M71 — every *.workflow.js MUST be runtime-native: the Anthropic Workflow tool
// sandbox provides ONLY the globals agent/parallel/pipeline/log/phase/budget/args.
// It does NOT provide require/module/fs/path/child_process/process, and Date.now /
// Math.random are not available either. Any such call throws a ReferenceError at
// runtime (the bug that made EVERY GSD-T workflow silently fail and fall back to a
// hand-driven run).
//
// `node --check` only validates syntax — it cannot catch a forbidden global. This
// static lint is the cheap mechanical guard; a real-sandbox run is the other half
// of the acceptance gate (per M71 decision: "both").
//
// 2026-12-09: the lint reads the script's CODE — comments and the text of string and
// template literals are removed first, `${ … }` interpolations are kept. A reviewer
// prompt may carry a shell command for the reviewer's own Bash (the scan's file-list
// one-liner is `node -e "…require(…)…"`); that text runs in the agent's shell, not in
// the sandbox. What the sandbox executes is what is checked.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const WF_DIR = path.resolve(__dirname, "..", "templates", "workflows");

// Forbidden tokens that indicate a Node/CommonJS dependency the sandbox lacks.
const FORBIDDEN = [
  /\brequire\s*\(/,                 // require("fs"), require("./_lib.js")
  /\bmodule\.exports\b/,
  /\bchild_process\b/,
  /\bspawnSync\b/,
  /\bexecSync\b/,
  /\bexecFileSync\b/,
  /\bprocess\s*\./,                 // process.execPath, process.argv, process.env, process.cwd()
  /\bfs\s*\.\s*[A-Za-z]/,           // fs.readFileSync and every other fs call
  /\bpath\s*\.\s*(join|resolve|dirname|basename|relative|sep)\b/,
  /\bDate\s*\.\s*now\b/,
  /\bnew\s+Date\b/,
  /\bMath\s*\.\s*random\b/,
];

/**
 * The script with comments and literal text removed. String and template-literal
 * CONTENT becomes nothing; the code inside a template's `${ … }` is kept (and cleaned
 * the same way), because that code does run in the sandbox.
 */
function codeOnly(src) {
  let i = 0;
  const REGEX_MAY_FOLLOW = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);

  // Template text is dropped; each ${ … } inside it is read as code.
  function template() {
    let out = "";
    while (i < src.length && src[i] !== "`") {
      if (src[i] === "\\") { i += 2; continue; }
      if (src[i] === "$" && src[i + 1] === "{") {
        i += 2;
        out += " " + code(true) + " ";
        continue;
      }
      i++;
    }
    i++; // the closing backtick
    return out;
  }

  // Code up to the end of the source, or (inInterpolation) up to the brace that closes it.
  function code(inInterpolation) {
    let out = "";
    let depth = 0;
    let lastSignificant = "";
    while (i < src.length) {
      const ch = src[i];
      const next = src[i + 1];
      if (ch === "/" && next === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
      if (ch === "/" && next === "*") { i += 2; while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i += 2; continue; }
      if (ch === "/" && REGEX_MAY_FOLLOW.has(lastSignificant)) {
        // a regex literal: skip to its unescaped closing slash, stepping over [classes]
        i++;
        let inClass = false;
        while (i < src.length && src[i] !== "\n") {
          if (src[i] === "\\") { i += 2; continue; }
          if (src[i] === "[") inClass = true;
          else if (src[i] === "]") inClass = false;
          else if (src[i] === "/" && !inClass) break;
          i++;
        }
        i++;
        out += " ";
        lastSignificant = "/";
        continue;
      }
      if (ch === '"' || ch === "'") {
        i++;
        while (i < src.length && src[i] !== ch) { if (src[i] === "\\") i++; i++; }
        i++;
        out += ch + ch;
        lastSignificant = ch;
        continue;
      }
      if (ch === "`") { i++; out += "`" + template() + "`"; lastSignificant = "`"; continue; }
      if (inInterpolation && ch === "{") depth++;
      if (inInterpolation && ch === "}") {
        if (depth === 0) { i++; return out; }
        depth--;
      }
      out += ch;
      if (!/\s/.test(ch)) lastSignificant = ch;
      i++;
    }
    return out;
  }

  return code(false);
}

function forbiddenHits(src) {
  const hits = [];
  codeOnly(src).split("\n").forEach((line) => {
    for (const re of FORBIDDEN) {
      if (re.test(line)) hits.push(`  ${line.trim().slice(0, 100)}  [${re}]`);
    }
  });
  return hits;
}

// M81: ALL workflows are runtime-native. Every *.workflow.js must pass the lint.
const RUNTIME_NATIVE = [
  "gsd-t-scan.workflow.js",
];

test("every shipped workflow is in the runtime-native list", () => {
  const shipped = fs.readdirSync(WF_DIR).filter((f) => f.endsWith(".workflow.js")).sort();
  assert.deepEqual(shipped, [...RUNTIME_NATIVE].sort());
});

for (const f of RUNTIME_NATIVE) {
  test(`${f} contains no sandbox-forbidden Node/CommonJS calls`, () => {
    const hits = forbiddenHits(fs.readFileSync(path.join(WF_DIR, f), "utf8"));
    assert.equal(
      hits.length,
      0,
      `${f} uses sandbox-forbidden calls (will throw ReferenceError at runtime):\n${hits.join("\n")}`
    );
  });

  // The script hard-codes no model on any step (2026-12-09). A reviewer runs on the
  // session's model unless the lead session named another one for that slice in the
  // plan it passes as args; the merge, which sets the final ranking, never takes one.
  test(`${f} hard-codes no model: a reviewer's model comes only from the plan, the merge has none`, () => {
    const src = fs.readFileSync(path.join(WF_DIR, f), "utf8");
    const code = codeOnly(src);
    // String literals are emptied by codeOnly, so a literal pin would read `model: ""`.
    assert.doesNotMatch(code, /[{,]\s*model\s*:\s*["'`]/, "no option object names a model literal");
    for (const m of code.matchAll(/\.model\s*=(?!=)\s*([^;\n]+)/g)) {
      assert.equal(m[1].trim(), "model", "a model is only ever set from a value handed in, never a literal");
    }
    const merge = src.slice(src.indexOf('phase("Merge")'));
    assert.match(merge, /\{ label: "merge:register", phase: "Merge", schema: MERGE_SCHEMA \}/,
      "the merge step takes no model option, so it runs on the session's model");
    assert.doesNotMatch(codeOnly(merge), /withModel\(/, "and nothing routes a chosen model to it");
  });
}

test("the lint catches forbidden calls in code, including inside a template interpolation", () => {
  // A meta-test: a lint that strips too much catches nothing.
  assert.equal(forbiddenHits('const fs = require("fs");').length, 1, "a bare require");
  assert.equal(forbiddenHits("const p = `at ${process.cwd()}`;").length, 1, "process inside ${ }");
  assert.equal(forbiddenHits("const t = Date.now();").length, 1, "Date.now");
  assert.equal(forbiddenHits("const r = Math.random();").length, 1, "Math.random");
  assert.equal(forbiddenHits("const q = (v) => String(v).replace(/'/g, \"x\"); const d = new Date();").length, 1,
    "code after a regex literal holding a quote is still read");
});

test("the lint does not read prompt text or comments as code", () => {
  const fine = [
    "// No require, fs, path, child_process, process or Date.",
    "const prompt = `run: node -e \"const p=require(process.argv[1])\" ${planPath}`;",
    'const note = "process.exit and Date.now are named here only";',
  ].join("\n");
  assert.deepEqual(forbiddenHits(fine), []);
});

test("the runtime-native list is non-empty (guard against silently disabling the lint)", () => {
  assert.ok(RUNTIME_NATIVE.length >= 1, "at least scan must be runtime-native");
});

// NOTE: a dangling-reference bug (a removed stage leaving `render` referenced in the
// final return) crashed run wf_9c993376-097 with ReferenceError AFTER 44 agents ran.
// `node --check` can't catch that (valid syntax, undefined only at runtime). A regex
// undefined-reference linter proved too crude (false-positives on object keys), so
// the guard against this class of bug is the ACCEPTANCE GATE: every runtime-native
// workflow must be RUN in the real sandbox to completion before shipping — see the
// M71 process note. node --check + this forbidden-globals lint are necessary but NOT
// sufficient; the live run is the proof.
