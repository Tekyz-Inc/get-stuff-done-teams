# GSD-T: Scan — Review the Whole Codebase for Defects

Review every code file in the project and write the tech-debt register, worst first. A program plans the scan; you choose the model each slice needs; a Workflow fans the reading out, one reviewer per slice of the code. Don't run the review by hand: a hand-run scan has no plan to check its coverage against.

## Step 1: Plan

Run this in the project folder:

```bash
gsd-t scan-plan
```

It prints one JSON object. Read `status`:

- `nothing-to-scan` — the project has no code yet. Say so in one line and stop.
- `graph-unavailable` (exit 3) — the code graph was missing or broken and one rebuild did not fix it. Show `reason`, `detail` and `remedy`, and stop. The scan does not continue without the graph, and nothing here falls back to grep.
- `planned` — the code is cut into slices. `planPath` is the full plan (`.gsd-t/scan/plan.json`, with every file path); `slices` lists each slice's key, file count and line count; `totals` is the whole project.

Say what the plan found before going on: files, lines and slices, plus anything in `soloOversizedFiles` (a file bigger than a slice's budget, reviewed alone), `skippedBinary` and `skippedSnapshots` (named so they are not silently missing).

The cut follows the folder tree and the line budget, so the same project always gets the same slices. A model does not size the code or choose the cut.

## Step 2: Choose the model for each slice

The scan's cost is its reviewers, so give each slice the cheapest model that can do that slice's job. You decide, per slice, from what is in it: the plan gives each slice's `lines` and `testLines`, and `.gsd-t/scan/plan.json` lists its files.

| What the slice holds | Model |
|---|---|
| Product code: anything that handles sign-in, permissions, money, personal data, database writes or input from outside; core logic; anything you are unsure about | leave `model` out — the reviewer runs on this session's model |
| Almost all tests, fixtures, mocks, generated code or build scripts (`testLines` close to `lines`, or the file names say so) | `"sonnet"` |
| The check of documents against code | `docsModel: "sonnet"` |

- The merge always runs on this session's model: it sets the final ranking.
- When in doubt, leave `model` out. A weaker reviewer on product code is how critical security defects were missed on a real project; a stronger one on test code only costs tokens.
- Don't use `"haiku"` for a reviewer.
- Tell the user the choice before running: which slices go to which model, and why, in one line each.

## Step 3: Run the Workflow

Resolve the script's absolute path (it ships inside the installed package, so a relative path does not resolve from a project):

```bash
gsd-t workflow-path scan
```

Then call the `Workflow` tool with that path and the plan, copied from Step 1's output:

```js
{
  scriptPath: "<the path `gsd-t workflow-path scan` printed>",
  args: {
    projectDir: "<projectDir from the plan>",
    planPath: "<planPath from the plan>",
    slices: [ /* the plan's slices array, with `model` added to the slices you chose a cheaper model for */ ],
    docsModel: "sonnet",   // optional
    totals: { /* the plan's totals, unchanged */ }
  }
}
```

The Workflow runs one reviewer per slice on the model you chose for it (each reads every file in its slice and reports confirmed defects with file, line and how it breaks), one more reviewer that checks the documents against the code, then one merge step that writes the register. Reviewers use the code graph for callers and reach. No documents are written: living docs go stale, so a document that disagrees with the code is reported as a finding instead.

## Step 4: Read the result

```js
{
  status: "complete" | "failed",
  slices: 12,
  filesPlanned: 840, filesRead: 840,
  filesNotRead: [ { slice, file, reason } ],   // empty when every file was read in full
  findings: 96, merged: 7,
  counts: { critical, high, medium, low, total },
  tdRange: "TD-41..TD-129",
  registerPath: ".gsd-t/techdebt.md",
  archivePath: ".gsd-t/scan/archive/techdebt-YYYYMMDD-HHMM.md" | null,
  models: [ { slice, model } ]                  // "session" where none was named
}
```

- `complete` — report it (Step 5).
- `failed`, reason `slices-failed` — some reviewers returned nothing, so no register was written. Call `Workflow` once more with the same `scriptPath` and `args` plus `resumeFromRunId` set to this run's id: finished reviewers replay from cache and only the failed ones run again. If it fails again, report which slices and stop.
- `failed`, reason `merge-failed` — the reviews finished but the register was not written. Resume the same way, once.
- `failed`, reason `too-many-findings-for-one-merge` or `bad-args` — show `detail` and stop.

## Step 5: Report

Tell the user, in plain words:

- how many files were read out of how many planned, and any `filesNotRead` with their reasons — coverage is files read, not slices finished;
- the count per severity, and each critical and high item in one line: what breaks and where;
- where the register is, and where the previous one was archived.

The scan commits nothing; the register stays uncommitted for the user to review. Add a Decision Log line to `.gsd-t/progress.md` with the counts.

$ARGUMENTS
