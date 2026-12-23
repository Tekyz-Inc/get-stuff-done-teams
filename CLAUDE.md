# GSD-T

General rules live in `~/.claude/CLAUDE.md`. This file covers only what is specific to this repo.

## What is live

The repo holds two generations. **Work goes into the plugin unless David names v6.**

| | Where | State |
|---|---|---|
| **GSD-T 7, a Claude Code plugin** (`gsd-t@tekyz`) | `plugin/`, listed in `.claude-plugin/marketplace.json` | In use on this Mac since 2026-12-22 |
| **GSD-T 6, the npm package** (`@tekyzinc/gsd-t`) | `bin/`, `commands/`, `scripts/`, `templates/`, `examples/`, `package.json` | Uninstalled from this Mac; the code is kept |

- **The plugin is read live from this folder**, for both the main and the Hilo account. An edit in `plugin/` on `main` reaches every new session at once, so test it on a branch in a worktree first.
- `gsd-t …` CLI calls and `/gsd-t-*` commands no longer exist on this Mac. The plugin's commands are `/gsd-t:architect`, `/gsd-t:red-team`, `/gsd-t:checkin` and `/gsd-t:demo-videos`.
- Undo list for the switch: `~/.claude/backups/gsd-t-switch-2026-12-22/`.
- `README.md`, `GSD-T-README.md` and most of `docs/` still describe v6.

## The plugin

| Part | Path |
|---|---|
| Rules, the source for the block in `~/.claude/CLAUDE.md` | `plugin/RULES.md` |
| Hooks: clock, date guard, repeat-test and wait guard, unpushed-work warning | `plugin/hooks/hooks.json`, `plugin/scripts/`, `plugin/bin/unpushed-work` |
| Skills | `plugin/skills/` |
| Version | `plugin/.claude-plugin/plugin.json` |

- A rule change goes in `plugin/RULES.md` and in the block between the `GSD-T:START` and `GSD-T:END` markers in `~/.claude/CLAUDE.md`, in the same pass.
- Hook scripts use only Node built-ins and run from the plugin folder alone. `test/plugin-kit.test.js` checks this and counts the hook commands.
- Changing a skill changes how Claude works in every project: treat it as code and verify it by running it.

## Commands

| | |
|---|---|
| Test | `npm test` (Node's test runner) · plugin only: `node --test test/plugin-kit.test.js` |
| Heavy real-repo graph tests | `GSDT_SLOW_TESTS=1 npm test` |
| Expected branch | `main` |

## If you work on the v6 package

- `bin/gsd-t-install-check.cjs` reads `PROJECT_BIN_TOOLS` from the source text of `bin/gsd-t.js`: keep its `const PROJECT_BIN_TOOLS = [ … ];` shape.
- Retiring a file: add it to `RETIRED_V6` in `bin/gsd-t.js` with a verbatim header line from the shipped file, plus a hook marker if it was a hook.
- A command, hook or bin tool added or removed also changes `README.md`, `GSD-T-README.md`, `docs/GSD-T-README.md`, `templates/CLAUDE-global.md` and, for hooks, `docs/infrastructure.md`.
- `*.workflow.js` scripts run in a sandbox with no `require`, `fs`, `path`, `child_process` or `process`, and `args` arrives as a JSON string. `test/m71-workflow-runtime-native-lint.test.js` enforces it.
- Few runtime dependencies is a guiding principle, not a hard rule.

## Don't

- Don't `git add -A` here: it picks up runtime logs. Stage the files you changed.
- Don't add trace or audit logging: this is not a running application (`.gsd-t/trace-optout.json`, `.gsd-t/audit-optout.json`).

## Where things are written down

| | |
|---|---|
| State and decisions | `.gsd-t/progress.md` |
| Interfaces between parts | `.gsd-t/contracts/` |
| Architect plans | `.gsd-t/pseudocode/` |
