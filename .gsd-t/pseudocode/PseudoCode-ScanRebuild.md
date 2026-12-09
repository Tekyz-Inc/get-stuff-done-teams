# Scan Rebuild

A program plans the scan, one reviewer reads each piece of the code, and one step merges what they found into the tech-debt list.

```text
The user asks for a scan
  A program checks whether the project has any code of its own
    No code:  Say "nothing to scan yet" and stop — no reviewer runs
    Has code: Carry on

  The same program asks the code map (our searchable index of how the code connects) whether it can answer
    Answers:            Carry on
    Missing or damaged: Rebuild the map once, then ask again
      Answers now:  Carry on
      Still cannot: STOP — say why, and say to run the map's status check
                    Nothing searches the files by hand in its place

  The same program cuts the code into pieces, following the folder tree
    Does a folder fit in what one reviewer can read:
      Yes: It is one piece
      No:  Cut it into its sub-folders, and cut each of those the same way
    Small neighbouring pieces are packed together until they fill one reviewer's reading
    Is a single file bigger than one reviewer's reading:
      Yes: It is a piece by itself, and it is named in the plan
      No:  It stays with its folder

  The program checks its own arithmetic before anyone reads anything
    Does every code file appear in exactly one piece:
      Yes: Write the plan to a file and report it
      No:  STOP — this is a fault in the program, never a reason to scan anyway

  One reviewer per piece, all at once, each on the model the user is running
    Read every file in the piece, in full
    Look first for security holes and wrong results, then lost data and hidden failures
    Use the code map to see who is affected
    Report only what was confirmed in the code — the file, the line, and how it breaks
    Say how many files were read, and name any that were not finished

  One more reviewer checks the documents against the code
    Report each claim in a document that the code contradicts

  Did every reviewer come back with an answer:
    Yes: Carry on
    No:  STOP — name the pieces nobody read, write no list
         Running the scan again repeats only those pieces

  One merge step writes the tech-debt list
    Move the old list into the archive, and keep counting from its last number
    Fold together findings that are the same defect
    Put the worst first, in plain words: what breaks, where, and the fix
    Say how many files were read out of how many were planned
```

---

## What it does today

It grew to hold up weaker models, and the supports now cost more than they give.

```text
A scan starts
  A language model looks at the project and proposes how to cut it up
    The same project cut twice gives two different cuts
  Every command is run by a small helper that passes the result along
    A helper that reworded one result made the scan call a missing map "damaged"
    A helper that ran one command in the wrong folder fed another project's results to the reviewers
  Reviewers run on a cheaper model, with three tries for a formatting mistake that model made
  A second pass re-checks every finding
  Ten documents and a plain-English copy of the list are written on every scan
    They are out of date as soon as the code changes
  A five-file project takes thirty-five helpers
```

## What changes

```text
A program does everything that needs no judgment
  Counting, checking the map, cutting the code — the same answer every time

No helper stands between a command and its result

Every reviewer runs on the model the user chose
  Nothing is pinned to a cheaper or an older one

No documents are written
  A document that disagrees with the code is reported as a finding instead

"Coverage" means files read out of files planned
  A file nobody finished is named in the list

A five-file project takes three helpers: one reviewer, one document check, one merge
```

---

## The rules

```text
No model sizes the code or proposes the cut                [RULE] scan-setup-is-deterministic
Every code file lands in exactly one piece                 [RULE] every-file-exactly-one-slice
A missing or damaged map is rebuilt once, then it stops    [RULE] graph-failure-halts-never-greps
Every stop names the reason and what to do about it        [RULE] every-halt-names-its-remedy
Every reviewer runs on the user's own model                [RULE] scan-pins-no-model
A piece nobody read stops the scan; no list is written     [RULE] unread-slice-halts
Coverage counts files read, never pieces finished          [RULE] coverage-counts-files-not-slices
The scan writes one file: the tech-debt list               [RULE] scan-writes-no-documents
```

## ⚠ Divergence

⚠ Divergence: `slices-derive-from-graph-only` (PseudoCode-GraphDrivenSlicing) — superseded. That plan cut the code along the map's call links. This one cuts along the folder tree. Reason: the map's own groups were measured as one group of 336 files and 1,184 groups of one file each, which is not a readable cut, and a folder cut is repeatable with nothing to tune. The map still serves every reviewer.

⚠ Divergence: `scan-injects-structural-slice` — withdrawn. The scan no longer collects unused code and broken links up front and hands them to reviewers. Reviewers ask the map themselves, for their own files.

⚠ Divergence: the verify pass, the consolidation phase, the document phase, the plain-English copy and the shared copies are removed.

## What I confirmed with you

- Remove scaffolding built for weaker models and rebuild the scan. Source: you "Do what you recommended for one and two."
- A missing or damaged map must repair itself, and nothing may search by hand in its place. Source: you "for anything it should support but is broken or missing, it should then re-index the graph automatically without falling back on grep"
- That must be enforced by a program or a hook, not a sentence. Source: you "Make sure it's a rule which may be a hook because if it's just a narrative rule Claude may disregard it"

Open questions, with nothing built behind them:

- The separate plain-English copy of the list is gone; the list itself is now written in plain words first. Whether a separate copy is still wanted is the user's call.

## Why this shape

- **Objective.** Find real defects everywhere in a codebase and be able to show nothing was left out.
- **Conflict.** It retires the August plan to cut along the map's call links, named above.
- **Reuse.** The line-count tool that sizes pieces, the list of what counts as the project's own code, the rule that leaves out copied tools and design exports, and the map itself are all reused. Only the folder cut and the map check are new.
- **Simplicity.** A folder cut with a line budget is plain arithmetic. Keeping a model in the cut is what failed twice.
- **Duplication.** The new program reuses the existing code-file list rather than keeping a second one.
- **Risk.** A reviewer may still skip files; that is why each one reports its count and the list names the gap. A folder cut can separate two halves of one business rule; every reviewer is told to follow callers through the map for that reason.
- **No fallback.** No path continues after a failure. A map that stays unusable, a plan that does not add up, a reviewer with no answer and a failed merge each stop the scan with a named reason.

## Where it lives

- `bin/gsd-t-scan-plan.cjs` — `gsd-t scan-plan`: `measure`, `buildTree`, `cut`, `packFiles`, `plan`, `ensureGraph`
- `bin/gsd-t-slice-budget.cjs` — `listCodeFiles`, `hasCode`, `countLines`, `isSnapshotExportDir`
- `bin/gsd-t.js` — `_graphQueryHealing` (the map repairs itself on any query), the `scan-plan` route
- `templates/workflows/gsd-t-scan.workflow.js` — Review and Merge phases
- `commands/gsd-t-scan.md`, `commands/gsd-t-init-scan-setup.md` Step 4
- `scripts/gsd-t-graph-search-guard.js` — the hook that blocks a structural search, with or without a map
- `test/scan-plan.test.js`, `test/graph-self-heal.test.js`
