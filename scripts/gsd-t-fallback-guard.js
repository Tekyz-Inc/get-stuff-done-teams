#!/usr/bin/env node
/**
 * gsd-t-fallback-guard.js
 *
 * M106-D2 — PreToolUse hook on Write|Edit. Denies a write that introduces a
 * fallback, in code or in a plan, unless .gsd-t/fallbacks.json shows the user
 * approved it or Claude confirmed it with checkable evidence.
 *
 * [RULE] fallback-suspect-until-proven
 * [RULE] fallback-guard-denies-unapproved
 * [RULE] fallback-guard-halts-never-allows-on-error
 *
 * A fallback added while chasing a bug never appears in any plan — this is the
 * only trigger point that can catch it, because it fires at the moment the code
 * is written.
 *
 * ─── Stdin (Claude Code PreToolUse payload) ─────────────────────────────────
 *   { "tool_name": "Write"|"Edit", "cwd": "...",
 *     "tool_input": { "file_path": "...", "content"|"new_string": "..." } }
 *
 * ─── Decision contract ──────────────────────────────────────────────────────
 *   Deny:  {"hookSpecificOutput":{"hookEventName":"PreToolUse",
 *           "permissionDecision":"deny","permissionDecisionReason":"..."}}
 *   Allow: exit 0, no output.
 *
 * ─── HALT, never allow-on-error ─────────────────────────────────────────────
 *   This guard governs the No-Fallback rule, so it must not contain one. If the
 *   detector cannot run or its answer cannot be read, the write is DENIED with
 *   the reason — never quietly permitted. The single exception is a payload
 *   that is not a Write/Edit of source at all: that is "not applicable", not a
 *   failure, and it exits 0.
 *
 * Zero dependencies.
 */

"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { isPlanPath } = require("../bin/gsd-t-fallback-detect.cjs");

const SOURCE_EXT = new Set([".js", ".cjs", ".mjs", ".jsx", ".ts", ".tsx"]);
const TEST_PATH_RE = /(?:^|[\\/])(?:test|tests|__tests__|spec|e2e|fixtures?)[\\/]|\.(?:test|spec)\.[cm]?[jt]sx?$/i;

function deny(reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    },
  }) + "\n");
  process.exit(0);
}

function allow() { process.exit(0); }

/**
 * Locate the detector.
 *
 * Every project is supposed to carry its own copy. If it does not, the
 * project's install is broken, and the answer is to REPAIR it — which the
 * SessionStart heal hook does — not to hunt around for a copy somewhere else.
 * Hunting is what let binvoice run for weeks on 20 of 38 tools while every
 * update reported success.
 *
 * Returns the path, or throws with what is wrong. It never returns "not found"
 * as if that were an ordinary answer.
 */
function findDetector(projectDir) {
  const inProject = path.join(projectDir, "bin", "gsd-t-fallback-detect.cjs");
  if (fs.existsSync(inProject)) return inProject;

  // Running from inside the package itself (developing GSD-T).
  const inPackage = path.join(__dirname, "..", "bin", "gsd-t-fallback-detect.cjs");
  if (fs.existsSync(inPackage)) return inPackage;

  throw new Error(
    `This project has no copy of the fallback detector at ${inProject}, which means ` +
    `its GSD-T install is incomplete. Run 'gsd-t install-check' to repair it — do not ` +
    `work around it.`
  );
}

/** Thrown when the settings file exists but cannot be understood. */
class ConfigUnreadable extends Error {}

/**
 * Is the gate switched on for this project?
 *
 * A settings file that cannot be read is NOT assumed to mean "on" — that would
 * be a guess about what the project wanted. It throws, and the caller denies
 * the write and says why. Only an ABSENT file means "on", because absence is
 * unambiguous.
 */
function isEnabled(projectDir) {
  const p = path.join(projectDir, ".gsd-t", "fallback-gate.json");
  if (!fs.existsSync(p)) return true; // absent = on, by design
  let raw;
  try {
    raw = fs.readFileSync(p, "utf8");
  } catch (e) {
    throw new ConfigUnreadable(`${p} could not be read: ${e.message}`);
  }
  const cfg = JSON.parse(raw); // a parse failure throws, and the caller denies
  return cfg.enabled !== false;
}

/** The text this write replaces: the edited passage, or the file on disk. */
function existingText(tool, input, filePath, cwd) {
  if (tool === "Edit") return String(input.old_string);
  const p = path.resolve(cwd, filePath);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
}

function buildReason(findings, filePath) {
  const lines = [
    `This write adds ${findings.length === 1 ? "a fallback" : `${findings.length} fallbacks`} with no proof it is needed.`,
    "",
  ];
  for (const f of findings.slice(0, 5)) {
    lines.push(`  ${f.what}`);
    if (f.snippet) lines.push(`    ${f.snippet}`);
    if (f.rejected) lines.push(`    ${f.rejected}`);
    lines.push("");
  }
  lines.push(
    "A fallback continues after a failure. It produces wrong data that looks correct,",
    "and it removes the alarm for the bug that caused the failure.",
    "",
    "Remove it. That is the default: let the failure stop the work and be reported.",
    "Stop only what needed the thing that failed: finished work and other items still count,",
    "with the failure reported beside them.",
    "A case that could happen but has not (a 2 GB upload) gets no handling at all.",
    "Do not reword the line to get past this check, and do not ask the user about it.",
    "",
    "Keep it only if you can prove all three: this failure really happens here, its cause is",
    "outside our control, and stopping is worse than continuing. Then add an entry to",
    ".gsd-t/fallbacks.json and write again:",
    '  { "id", "location": "path/file.js#function", "whatFails", "whyNotHalt",',
    '    "whatItDoesInstead", "approvedBy": "claude",',
    '    "evidence": { "file": "a log, error report or saved reproduction output", "quote": "exact words" } }',
    "Save reproduction output or quoted vendor documentation under .gsd-t/evidence/.",
    'For a plan, "location" is the plan\'s path, and "planText" quotes its line.',
    "",
    `  File: ${filePath}`
  );
  return lines.join("\n");
}

function main() {
  let input = "";
  let done = false;

  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { input += c; });

  const finish = () => {
    if (done) return;
    done = true;

    let data;
    try {
      data = JSON.parse(input);
    } catch (_) {
      // An unparseable payload is not a write we can inspect — not applicable.
      return allow();
    }
    if (!data || typeof data !== "object") return allow();

    const tool = data.tool_name;
    if (tool !== "Write" && tool !== "Edit") return allow();

    const ti = (data.tool_input && typeof data.tool_input === "object") ? data.tool_input : {};
    const filePath = typeof ti.file_path === "string" ? ti.file_path : "";
    if (!filePath) return allow();

    const ext = path.extname(filePath);
    const cwd = (typeof data.cwd === "string" && data.cwd) ? data.cwd : process.cwd();
    // Judge a plan by its path inside the project: a branch folder called "plan-x" is not a plan.
    const inside = path.relative(cwd, path.resolve(cwd, filePath));
    const isPlan = isPlanPath(inside.startsWith("..") ? filePath : inside);
    if (!SOURCE_EXT.has(ext) && !isPlan) return allow(); // neither code nor a plan — not applicable
    const slashed = filePath.replace(/\\/g, "/");
    if (TEST_PATH_RE.test(slashed)) return allow();     // tests are exempt
    if (slashed.includes("/scratchpad/")) return allow(); // Claude's throwaway folder: nothing there ships

    const content = typeof ti.content === "string" ? ti.content
      : typeof ti.new_string === "string" ? ti.new_string
      : "";
    if (!content.trim()) return allow();

    let on;
    try {
      on = isEnabled(cwd);
    } catch (e) {
      return deny(
        "The fallback gate's settings could not be read, so it is unclear whether\n" +
        `this project has switched the gate off.\n\n${e.message}\n\n` +
        "Fix the file, or delete it to leave the gate on."
      );
    }
    if (!on) return allow();                          // switched off for this project

    let detector;
    try {
      detector = findDetector(cwd);
    } catch (e) {
      return deny(
        `${e.message}\n\n` +
        "This write cannot be checked, and allowing it unchecked is exactly what this\n" +
        "guard exists to prevent."
      );
    }

    const run = spawnSync(process.execPath,
      [detector, "--text", content, "--file", filePath, "--project", cwd, "--json"],
      { encoding: "utf8", timeout: 10000, maxBuffer: 8 * 1024 * 1024 });

    if (run.error || typeof run.stdout !== "string" || !run.stdout.trim()) {
      return deny(
        "The fallback check could not run, so this write cannot be verified.\n" +
        `Reason: ${run.error ? run.error.message : "the detector produced no output"}\n\n` +
        "This guard halts rather than letting an unchecked write through."
      );
    }

    let result;
    try {
      result = JSON.parse(run.stdout);
    } catch (_) {
      return deny("The fallback check returned something unreadable, so this write cannot be verified.");
    }

    if (result.exitCode === 64) {
      return deny(
        `The fallback check could not decide: ${result.error || "unknown reason"}\n\n` +
        (result.halt || "Fix the problem above, then write again.")
      );
    }

    if (result.ok) return allow();

    // A plan that already held the line is not adding it; only new lines are refused.
    const old = isPlan ? new Set(existingText(tool, ti, filePath, cwd).split(/\r?\n/).map((l) => l.trim())) : new Set();
    const added = result.findings.filter((f) => !old.has(f.text));
    if (!added.length) return allow();

    return deny(buildReason(added, filePath));
  };

  process.stdin.on("end", finish);
  process.stdin.on("error", finish);
  const wd = setTimeout(finish, 8000);
  if (wd.unref) wd.unref();
}

if (require.main === module) main();

module.exports = { buildReason, findDetector, isEnabled };
