# Workflows — GSD-T Framework (@tekyzinc/gsd-t)

## Last Updated: 2026-10-10 (v6.0.10 slim-down)

## User Workflows

### Install GSD-T

1. `npx @tekyzinc/gsd-t install`
2. Commands land in `~/.claude/commands/`; the GSD-T block is merged into `~/.claude/CLAUDE.md` (only the content between the `GSD-T:START` / `GSD-T:END` markers is replaced); hooks are registered in `~/.claude/settings.json`; SCIP indexers are installed.
3. Anything an earlier version installed and v6 no longer ships is removed and named in the output.

### Onboard a project

1. In the project, run `/gsd-t-init-scan-setup`.
2. It sets up git, runs `gsd-t init` (CLAUDE.md, docs/, .gsd-t/, bin/ tools, registration), runs `/gsd-t-scan`, then rewrites the project CLAUDE.md from the repo as it is now and logs the rewrite.
3. Existing `.gsd-t/` artifacts only skip re-creating directories; scan and the CLAUDE.md refresh always run.

### Everyday change

1. Claude reads the request, the project CLAUDE.md and the relevant docs.
2. Design with real choices (more than one reasonable answer, several parts of the system, costly to redo) → `/gsd-t-architect` → PseudoCode plan → user approves direction. Clear path → skip it and build.
3. Claude builds and tests directly. Structural questions go through `gsd-t graph`.
4. Risky change → `/gsd-t-red-team` → fix CRITICAL/HIGH, re-attack (two rounds max).
5. Commit with docs, tests and a timestamped Decision Log line in the same commit.

### Debug

1. `/gsd-t-debug "<symptom>"` is a plain command: the session follows its steps itself, with no Workflow.
2. Reproduce: run the failing test or trigger the error and capture the output. No reproduction → stop and say what was tried.
3. Localize: `gsd-t graph blast-radius`, `who-calls`, `who-imports`, `body` for the failing area, or a plain search. A missing graph builds itself; a broken graph → halt and say so.
4. Cycle 1: one root-cause hypothesis → smallest fix → rerun the reproduction and the affected tests.
5. Cycle 2 (only if cycle 1 failed): a different hypothesis, or why the first fix was incomplete.
6. Still failing → halt: report the symptom, both hypotheses, what each fix changed and why it failed, and what to check next. No third cycle.
7. Fixed → affected suite (and E2E if the project has it), a regression test if none covered the bug, commit, Decision Log line.

### Scan

1. `/gsd-t-scan` runs `gsd-t scan-plan`, a program with no model. No code yet → stop. Graph missing or broken → rebuilt once; still unusable → stop (exit 3, no grep fallback).
2. The same program cuts the code into slices by folder tree and line budget, every file in exactly one slice, and writes `.gsd-t/scan/plan.json`.
3. The session chooses a model per slice (product code stays on the session's model; a slice that is almost all tests or generated code may go to a cheaper one), then resolves `gsd-t workflow-path scan` and calls the Workflow with the plan.
4. Review: one reviewer per slice reads every file in it, on the model chosen for that slice, using the graph for callers and reach; one more checks the documents against the code. A reviewer that returns nothing stops the scan before anything is written.
5. Merge: one agent, on the session's model, folds duplicates, ranks worst first, archives the prior register and writes `.gsd-t/techdebt.md` (TD numbering continues). No documents are written.

### Pause and resume

- `/gsd-t-pause` writes `.gsd-t/continue-here-{timestamp}.md`: position, last action, next action, blockers.
- `/gsd-t-resume` reads the newest continue-here file and `.gsd-t/progress.md`, reports, and continues.

### Work in a worktree

1. `gsd-t pick-worktree --name <branch>` → prints the path; `cd` there and start Claude.
2. New worktree → created under `~/Worktrees/<project>/<branch>/` and provisioned (carry config + secrets, skip session state, install from lockfile).
3. Existing free worktree → entered. Occupied, or a folder git doesn't know as that branch's worktree → refused.

### Reach a non-local environment

1. Read `## Environments` in `docs/infrastructure.md`.
2. Hit → run the recorded command; the secret comes from its vault via `$VAR`.
3. Miss → halt, ask the user, `record` the row first, add the permission entry, then proceed.

### Demo videos

1. `/gsd-t-demo-videos` checks prerequisites (fixed-voice TTS, auto-editor, Playwright project pinned to 1440×900).
2. Copies `templates/demo-videos/` into the project, writes a spec + narration lines per walkthrough.
3. Voices lines (one sentence per request, cached), records, trims, muxes, normalises loudness, checks; re-renders until the checks pass.

## Technical Workflows

### Hook registration

Each guard hook has a marker string. On install, the one registrar (`upsertGsdtHook`, also used for update-check and auto-route) finds an existing entry by its package-installed script path, refreshes a stale command, removes duplicates and copies on other events, or adds it. `removeRetiredHooks` removes entries that run a `RETIRED_V6.hookMarkers` script from a package-installed path; a user hook running a same-named script from its own repo is never touched. `uninstall` removes every GSD-T marker.

### Update all projects

1. `gsd-t update` (or `/gsd-t-version-update-all`).
2. `npm install -g` failure halts before anything is touched.
3. Global: preflight (settings.json shape, symlinks, CLAUDE.md markers — halt with a fix, nothing changed); installed version differs → full update; same version → still compare the CLAUDE.md section and retire old hooks and files (moved to `~/.claude/.gsd-t-retired/<date>/`).
4. Per registered project: symlink preflight on `bin/`; move listed retired tools whose header matches a shipped sentinel to `.gsd-t/retired/<date>/`; copy `PROJECT_BIN_TOOLS` into `bin/` (a copy that fails halts that project). The GSD-T source repo is skipped. Any halted project makes `gsd-t update` exit non-zero.

### Install self-heal

At session start `gsd-t-install-heal.js` runs `gsd-t-install-check` on the project: missing tools are copied from the installed package and logged; anything it can't repair halts with a message.

### CLAUDE.md changelog

- SessionStart: `gsd-t-changelog-check.js` compares `CLAUDE.md` mtime to the last entry in `CLAUDE.md updates.md`; newer → appends "External update detected".
- After Write/Edit to `CLAUDE.md`: `gsd-t-changelog-post-edit.js` reminds Claude to append an entry (`bin/gsd-t-claude-md-changelog.cjs append`).

### Version bump

Semver with a two-digit patch (reset to 10). Version lives in `package.json`, `package-lock.json`, `.gsd-t/progress.md`, README, CHANGELOG, and the git tag.

### Publish (this repo)

`/cpua`: `npm test` → bump version + CHANGELOG + progress.md → commit → tag + push → GitHub workflow `publish.yml` publishes to npm (trusted publishing) → poll until the registry serves the tarball → clean npm cache → install by tarball → verify the installed version on disk → `gsd-t install` → `update-all` → re-check. Any step that reports success without the change landing halts.
