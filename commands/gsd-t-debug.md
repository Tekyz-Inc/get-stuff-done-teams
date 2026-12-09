# GSD-T: Debug — Reproduce, Localize, Fix in Two Cycles

Debug the failing test or runtime error described at the end of this file. You do the work yourself, in this session. The limit is two fix cycles, per the Debugging rule in `~/.claude/CLAUDE.md`: after two failed cycles on the same symptom you stop patching, re-examine the premise and report what was tried.

Work inside the project folder the user named. If they named none, that is the current project.

## Step 1: Reproduce

Run the failing test or trigger the error, and capture the output: the command, the error text and the stack trace.

If you cannot reproduce it, stop. Report what you ran and what happened instead. Do not fix a failure you have not seen.

## Step 2: Localize with the code graph

Answer structural questions with the graph, not with grep:

- `gsd-t graph blast-radius <file>` — what the failing file reaches and what depends on it
- `gsd-t graph who-calls <symbol>` — the callers of the failing function
- `gsd-t graph who-imports <file>` — the files that import it
- `gsd-t graph body <fn>` — the function's source, with its imports and callers

If the graph is missing, build it with `gsd-t graph index` and run the query again. If it is broken (the build fails, or queries still fail after it), halt and say so, with the error; `gsd-t graph status` shows its state. Do not grep for callers or imports in its place.

Grep is for text the graph does not index: error strings, config, `.md`, `.json`, `.sql`.

## Step 3: Fix, in at most two cycles

Each cycle:

1. State one root-cause hypothesis.
2. Make the smallest fix that follows from that hypothesis.
3. Rerun the reproduction from Step 1 and the tests the change affects.

If cycle 1 does not fix it, cycle 2 needs either a different hypothesis or an explanation of why the first fix was incomplete. Do not retry the same idea.

A graph query re-indexes changed files before it answers, so queries after an edit reflect the fix.

## Step 4: After two failed cycles, halt

Stop patching and re-examine the premise. Report:

- the symptom, with the reproduction output
- both hypotheses
- what each fix changed and why it failed
- what to check next

Do not start a third cycle.

## Step 5: When it is fixed

1. Run the affected test suite, and the E2E suite if the project has one.
2. If no existing test covered the bug, add a regression test.
3. Commit per the project's rules.
4. If the project keeps `.gsd-t/progress.md`, add a Decision Log line with the root cause and the fix.

Report the root cause, the files changed and the test results.

$ARGUMENTS
