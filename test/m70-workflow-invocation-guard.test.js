"use strict";

// M70 — every workflow-backed command file must carry an imperative "invoke the
// Workflow tool, do not hand-drive" guard. Origin: a brand-new session running a
// scan read the v4.0.16 command file and STILL hand-drove the 18-slice fan-out
// (skipping the deterministic synthesis/document/render stages) because the prose
// described the workflow's internals and read like a to-do list. The guard states,
// at the top, that the command's job is to call the Workflow tool and why a
// hand-driven run is incomplete; this test keeps it from regressing. (2026-12-08:
// the scan guard was rewritten as one plain paragraph with its reason, so the test
// checks what the guard says, not a ⛔ marker or capital letters.)

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const CMD_DIR = path.resolve(__dirname, "..", "commands");

// Commands whose body invokes the Workflow tool (must carry the guard).
const WORKFLOW_COMMANDS = ["scan"];

// /gsd-t-debug is the opposite case: a plain command the session follows itself.
// It must not send the session looking for a Workflow that no longer ships.
test("gsd-t-debug.md is a plain command: no Workflow call, no workflow-path lookup", () => {
  const body = fs.readFileSync(path.join(CMD_DIR, "gsd-t-debug.md"), "utf8");
  assert.doesNotMatch(body, /workflow-path/, "does not resolve a workflow path");
  assert.doesNotMatch(body, /scriptPath|Workflow\(|`Workflow` tool|Workflow tool/, "does not call the Workflow tool");
  assert.equal(body.trimEnd().split("\n").pop(), "$ARGUMENTS", "the symptom arrives in $ARGUMENTS on the last line");
});

for (const c of WORKFLOW_COMMANDS) {
  test(`gsd-t-${c}.md carries the do-not-hand-drive Workflow guard`, () => {
    const fp = path.join(CMD_DIR, `gsd-t-${c}.md`);
    const body = fs.readFileSync(fp, "utf8");
    // The guard must appear in the first ~30 lines (top of file), not buried after
    // the prose where an agent has already started improvising.
    const head = body.split("\n").slice(0, 30).join("\n");
    assert.match(head, /`Workflow` tool|Workflow tool/, `gsd-t-${c}.md must name the Workflow tool near the top`);
    assert.match(
      head,
      /do not hand-drive|do NOT .*hand-driv|Don't run the (scan|stages) by hand/i,
      `gsd-t-${c}.md guard must forbid hand-driving and direct to the Workflow tool`
    );
  });
}

// The scan command (the proven failure case) must explicitly forbid self-slicing and
// self-spawning finders, and say what a hand-driven run leaves out.
test("gsd-t-scan.md guard explicitly forbids self-slicing / self-spawning finders", () => {
  const body = fs.readFileSync(path.join(CMD_DIR, "gsd-t-scan.md"), "utf8");
  const head = body.split("\n").slice(0, 30).join("\n");
  assert.match(head, /no volume probe, slicing or finder agents of your own/, "names the slicing and finder-spawning it forbids");
  assert.match(head, /a hand-driven scan skips the deterministic synthesis and document stages/, "says what a hand-driven run leaves out");
});
