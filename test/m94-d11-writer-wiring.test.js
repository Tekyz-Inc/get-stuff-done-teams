"use strict";

/**
 * M94-D11 — Writer Command Wiring Test (manifest-driven)
 *
 * [RULE] writer-wiring-test-manifest-driven
 * [RULE] debug-reader-and-writer-both
 *
 * v6: execute/wave/quick/test-sync/design-build were cut; debug is the one writer.
 * 2026-12-09: debug is a plain command (no Workflow script); its manifest row has no
 * workflow file, and the workflow assertions now read the command text.
 *
 * Design (manifest-driven, T0 owns this file):
 *   Reads the d8 consumer manifest and for each WRITER-role row asserts:
 *   1. The command file directs its mapped structural graph query (not grep/raw-read)
 *      for the structural question (READER half).
 *   2. The command or workflow file directs a re-index of touched files after edits
 *      (WRITER half — re-index / freshness trigger).
 *   3. The command fails LOUD on graph-unavailable (no silent grep fallback).
 *   4. The command passes the d8 anti-grep lint (no structural-grep-fallback).
 *
 *   Additionally:
 *   5. execute/wave disjointness: the disjointness check consults the graph
 *      (not only literal Touches overlap) — SAFETY-CRITICAL.
 *   6. debug: BOTH reader (blast-radius/who-calls) AND writer (re-index) halves present.
 *   7. test-sync: uses the test-impl+untested-impl verbs.
 *   8. design-build: uses who-imports/cluster verb.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const CONTRACT_PATH = path.join(ROOT, ".gsd-t", "contracts", "graph-consumer-wiring-contract.md");

// ─── Helpers (shared with d10 reader test) ───────────────────────────────────

/**
 * Parse the §Consumer Manifest table from the wiring contract.
 * Returns an array of {commandFile, workflowFile, role, verbs, replacesGrepFor}.
 */
function parseManifest(contractText) {
  const rows = [];
  const lines = contractText.split("\n");
  let inTable = false;
  let headerPassed = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!inTable) {
      if (trimmed.startsWith("| Command File") && trimmed.includes("Workflow File")) {
        inTable = true;
        headerPassed = false;
        continue;
      }
      continue;
    }
    if (!headerPassed) {
      if (trimmed.startsWith("|---") || trimmed.startsWith("| ---")) {
        headerPassed = true;
      }
      continue;
    }
    if (!trimmed.startsWith("|")) break;
    const cols = trimmed.split("|").slice(1, -1).map((c) => c.trim());
    if (cols.length < 5) continue;
    const strip = (s) => s.replace(/^`|`$/g, "").trim();
    const [commandFile, workflowFile, role, verbs, replacesGrepFor] = cols.map(strip);
    if (!commandFile || commandFile.startsWith("_(") || commandFile.startsWith("_d")) continue;
    rows.push({ commandFile, workflowFile, role, verbs, replacesGrepFor });
  }
  return rows;
}

/**
 * Read a repo file as UTF-8. Returns null if missing.
 */
function readFile(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return null;
  return fs.readFileSync(full, "utf8");
}

/**
 * Check whether a text contains a structural-grep fallback (in a catch/else after a graph query).
 * Returns the offending line text or null if clean.
 */
function detectStructuralGrepFallback(text) {
  if (!text) return null;
  const structuralVerbs = [
    "who-imports", "who-calls", "blast-radius", "dependents",
    "dead-code", "orphan", "cycles", "cluster", "test-impl",
  ];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;
    if (trimmed.includes("grep") && !trimmed.includes("grep(") && !trimmed.includes("execSync") &&
        !trimmed.includes("spawn") && !trimmed.includes("`grep ")) continue;
    const hasGrepCall =
      (trimmed.includes("execSync") && trimmed.includes("grep")) ||
      (trimmed.includes("`grep ")) ||
      (trimmed.includes('"grep ')) ||
      (trimmed.includes("'grep "));
    if (!hasGrepCall) continue;
    if (/TODO|FIXME|NOTE|carve.out|exempt|legitimate|text.search|text-search|announced|text-content/i.test(line)) continue;
    const context = lines.slice(Math.max(0, i - 15), i).join("\n");
    const hasGraphQuery = structuralVerbs.some((v) =>
      context.includes(`graph ${v}`) || context.includes(`gsd-t graph`) || context.includes(`graph-query`)
    );
    const inFallback = /\b(catch|else if|else\s*\{|fallback|\|\|)\b/.test(context.slice(-400));
    if (hasGraphQuery && inFallback) {
      return line;
    }
  }
  return null;
}

// ─── Core: manifest-driven writer assertions ──────────────────────────────────

test("[RULE writer-wiring-test-manifest-driven] manifest has writer rows after d11 wiring", () => {
  const contractText = fs.readFileSync(CONTRACT_PATH, "utf8");
  const rows = parseManifest(contractText);
  const writerRows = rows.filter((r) => r.role === "writer");
  assert.ok(
    writerRows.length > 0,
    "consumer manifest must have at least one writer-role row after d11 wiring"
  );
});

test("[RULE writer-wiring-test-manifest-driven] each writer row: command file exists and references its mapped structural verb (READER half)", () => {
  const contractText = fs.readFileSync(CONTRACT_PATH, "utf8");
  const rows = parseManifest(contractText);
  const writerRows = rows.filter((r) => r.role === "writer");
  assert.ok(writerRows.length > 0, "must have at least one writer row");

  for (const row of writerRows) {
    const cmdText = readFile(row.commandFile);
    assert.ok(
      cmdText !== null,
      `writer command file ${row.commandFile} must exist`
    );
    const verbs = row.verbs.split(",").map((v) => v.trim()).filter(Boolean);
    for (const verb of verbs) {
      assert.ok(
        cmdText.includes(verb) || cmdText.includes(verb.replace("-", " ")),
        `writer command file ${row.commandFile} must reference structural verb "${verb}" from the manifest (READER half)`
      );
    }
  }
});

test("[RULE consumer-structural-grep-removed] each writer row: fails LOUD on graph-unavailable (no silent grep)", () => {
  const contractText = fs.readFileSync(CONTRACT_PATH, "utf8");
  const rows = parseManifest(contractText);
  const writerRows = rows.filter((r) => r.role === "writer");

  for (const row of writerRows) {
    const cmdText = readFile(row.commandFile);
    if (!cmdText) continue;
    assert.ok(
      cmdText.includes("graph-unavailable") ||
        cmdText.includes("graph unavailable") ||
        cmdText.includes("fail loud") ||
        cmdText.includes("FAIL LOUD") ||
        cmdText.includes("FAIL-LOUD") ||
        cmdText.includes("gsd-t graph status"),
      `writer command file ${row.commandFile} must document fail-loud on graph-unavailable [RULE consumer-structural-grep-removed]`
    );
  }
});

test("[RULE consumer-structural-grep-removed] each writer row: command file has no structural-grep fallback (anti-grep lint)", () => {
  const contractText = fs.readFileSync(CONTRACT_PATH, "utf8");
  const rows = parseManifest(contractText);
  const writerRows = rows.filter((r) => r.role === "writer");

  for (const row of writerRows) {
    const cmdText = readFile(row.commandFile);
    if (!cmdText) continue;
    const fallback = detectStructuralGrepFallback(cmdText);
    assert.equal(
      fallback, null,
      `writer command file ${row.commandFile} must NOT have a structural-grep fallback — found: ${fallback}`
    );
    // Also check the workflow file if it is distinct from the phase workflow
    if (row.workflowFile && row.workflowFile !== "templates/workflows/gsd-t-phase.workflow.js") {
      const wfText = readFile(row.workflowFile);
      if (wfText) {
        const wfFallback = detectStructuralGrepFallback(wfText);
        assert.equal(
          wfFallback, null,
          `writer workflow file ${row.workflowFile} must NOT have a structural-grep fallback — found: ${wfFallback}`
        );
      }
    }
  }
});

test("each writer row: command or workflow file directs re-index of touched files after edits (WRITER half)", () => {
  const contractText = fs.readFileSync(CONTRACT_PATH, "utf8");
  const rows = parseManifest(contractText);
  const writerRows = rows.filter((r) => r.role === "writer");
  assert.ok(writerRows.length > 0, "must have at least one writer row");

  for (const row of writerRows) {
    const cmdText = readFile(row.commandFile) || "";
    const wfText = (row.workflowFile && readFile(row.workflowFile)) || "";
    const combined = cmdText + "\n" + wfText;
    // The WRITER half must direct a re-index or freshness trigger on the touched set.
    // Acceptable patterns: "re-index", "reindex", "freshness", "gsd-t graph", "graph query",
    // "freshness_check_on_query", "touched files", "re-indexes touched"
    const hasReIndex =
      combined.includes("re-index") ||
      combined.includes("reindex") ||
      combined.includes("freshness") ||
      combined.includes("freshness_check_on_query") ||
      combined.includes("touched files") ||
      combined.includes("re-indexes") ||
      combined.includes("WRITER") ||
      combined.includes("writer half") ||
      combined.includes("WRITER half") ||
      combined.includes("re-indexe");
    assert.ok(
      hasReIndex,
      `writer command/workflow "${row.commandFile}" must direct a re-index/freshness trigger after edits (WRITER half)`
    );
  }
});

// ─── T1: execute/wave — SAFETY-CRITICAL disjointness ─────────────────────────

test("[RULE debug-reader-and-writer-both] debug command documents BOTH reader (blast-radius/who-calls) and writer (re-index) halves", () => {
  const text = readFile("commands/gsd-t-debug.md");
  assert.ok(text, "commands/gsd-t-debug.md must exist");
  // READER half: query blast-radius/who-calls to localize
  const hasReader =
    text.includes("blast-radius") || text.includes("who-calls");
  assert.ok(hasReader, "debug command must reference blast-radius or who-calls graph query (READER half) [RULE debug-reader-and-writer-both]");
  // WRITER half: re-index after fix
  const hasWriter =
    text.includes("re-index") || text.includes("reindex") ||
    text.includes("freshness") || text.includes("WRITER") ||
    text.includes("re-indexes") || text.includes("touched files");
  assert.ok(hasWriter, "debug command must reference re-index after fix (WRITER half) [RULE debug-reader-and-writer-both]");
});

// The debug Workflow was replaced by a plain command on 2026-12-09. What its test asserted
// about the workflow script — graph localization, loud failure, no grep fallback, the
// two-cycle loop — is asserted here against the command the session now follows.
test("[RULE debug-reader-and-writer-both] debug command: graph localization + loud halt + no grep fallback + two-cycle cap", () => {
  assert.equal(readFile("templates/workflows/gsd-t-debug.workflow.js"), null, "the debug workflow script no longer ships");
  const text = readFile("commands/gsd-t-debug.md");
  assert.ok(text, "commands/gsd-t-debug.md must exist");
  const lower = text.toLowerCase();

  // Reproduce before fixing, and stop when there is no reproduction.
  const repro = lower.indexOf("reproduce");
  const firstFix = lower.indexOf("## step 3");
  assert.ok(repro !== -1 && firstFix !== -1 && repro < firstFix, "reproduction comes before the fix step");
  assert.match(lower, /cannot reproduce[^.]*,\s*stop|no reproduction[^.]*stop/, "no reproduction → stop");

  // READER half: every graph verb the command names is one the CLI routes.
  const cli = readFile("bin/gsd-t.js");
  for (const verb of ["blast-radius", "who-calls", "who-imports", "body"]) {
    assert.ok(text.includes(`gsd-t graph ${verb} `), `debug command localizes with gsd-t graph ${verb}`);
    assert.ok(cli.includes(`case "${verb}":`), `gsd-t graph ${verb} exists in the CLI`);
  }

  // Missing graph is built; broken graph halts loudly; no structural grep in its place.
  assert.ok(text.includes("gsd-t graph index"), "a missing graph is built with gsd-t graph index");
  assert.match(lower, /broken[^.]*\bhalt\b/, "a broken graph halts");
  assert.equal(detectStructuralGrepFallback(text), null, "debug command must NOT have a structural-grep fallback");
  assert.doesNotMatch(lower, /(fall\s*back|fallback) to grep|grep (as a )?fallback/, "grep is never offered as a fallback");

  // At most two cycles, the second with a new hypothesis, then a halt with a report.
  assert.match(lower, /at most two (fix )?cycles/, "the cap is two fix cycles");
  assert.match(lower, /different hypothesis/, "cycle 2 needs a different hypothesis (or why the first fix was incomplete)");
  assert.match(lower, /after two failed cycles[^\n]*halt/, "two failed cycles → halt");
  assert.match(lower, /third cycle/, "a third cycle is ruled out");
  const haltStep = text.split(/^## /m).find((s) => /two failed cycles/i.test(s.split("\n")[0])) || "";
  for (const item of [/symptom/i, /both hypotheses/i, /why it failed/i, /check next/i]) {
    assert.match(haltStep, item, `the halt report covers ${item}`);
  }
});

// ─── T3: /quick — writer ─────────────────────────────────────────────────────
