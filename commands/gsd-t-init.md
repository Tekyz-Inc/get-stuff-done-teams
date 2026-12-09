# GSD-T: Init — Initialize Project

Set up a project for GSD-T. The `gsd-t init` program does the mechanical part; you do the parts that need reading the repo.

## Step 0: New project only — folder, git, GitHub

Do this step only when `$ARGUMENTS` names a project and the current directory is not already one (no `package.json`, `pyproject.toml`, `Cargo.toml`, `src/` or `CLAUDE.md`, and not inside a git repo that has files). Otherwise go to Step 1.

1. **Where projects live.** Read `~/.claude/.gsd-t-config` (one `key=value` per line: `projects_dir=…`, `github_org=…`). No `projects_dir` → it has to come from the user; once known, save it there so it is not needed again.
2. **Create the folder** `{projects_dir}/{project-name}` and work inside it from here on. If it already exists and has files, treat it as an existing project and go to Step 1.
3. **Git:** `git init`, then `git checkout -b main`.
4. **GitHub repo**, when `gh auth status` shows `gh` is installed and signed in: `gh repo create {github_org}/{project-name} --private --source=. --push` (leave out `{github_org}/` when no org is configured). Otherwise say the repo was not created and give the command to add a remote later: `git remote add origin {url}`. This is only about creating the repo: pushing uses git's own saved login, so test pushing with `git push --dry-run origin HEAD`, never with `gh auth status`.

## Step 1: Check what exists

- `.gsd-t/` already there → say what it holds and carry on. The program skips every file that exists, so nothing is overwritten. A reset is the user's call; don't delete anything.
- A legacy `.gsd/` folder → report it. Migrate its state into `.gsd-t/` only when the user asks.

## Step 2: Run the program

```bash
gsd-t init {project-name}
```

It creates `.gsd-t/progress.md` and `.gsd-t/contracts/`, the four living docs in `docs/` (requirements, architecture, workflows, infrastructure), a starter `CLAUDE.md` from the package template, copies the project tools into `bin/`, registers the project in `~/.claude/.gsd-t-projects`, and installs Playwright when the project has a UI and no Playwright yet. Read its output. If it fails, stop and report the error.

## Step 3: Fill in CLAUDE.md

The starter `CLAUDE.md` holds `{PLACEHOLDER}` tokens and comments that say what each section is for. Read the repo — package and config files, the README, existing docs, the current branch — and fill every token.

- Write only what is true of this project and not already in `~/.claude/CLAUDE.md`.
- Remove a section that has nothing true to say, as its comment instructs. Leave no token, `TBD` or `TODO` behind: a fact the repo cannot answer goes to the user as a question.
- Keep counts, version numbers and "currently in progress" notes out of it. Those go stale within a week and belong in `.gsd-t/progress.md` or in the code.
- If `CLAUDE.md` already existed, the program left it alone. Keep the user's wording; add only what is missing and true.

## Step 4: Version

Set `## Version:` in `.gsd-t/progress.md` from the project's own version file: `package.json`, `pyproject.toml`, `Cargo.toml`, `manifest.json` (browser extensions), or whichever file the project's `CLAUDE.md` names. A project with no version yet keeps what the program wrote.

## Step 5: Environments and the CLAUDE.md changelog

```bash
node bin/gsd-t-env-registry.cjs ensure-gitignore .
node bin/gsd-t-claude-md-changelog.cjs scaffold .
```

The first makes sure `.env` is git-ignored. The second creates `CLAUDE.md updates.md`, the append-only log of changes to `CLAUDE.md`.

`docs/infrastructure.md` ships with an empty `## Environments` table. Whenever the project later builds, provisions or configures an environment, record its row in the same pass with `node bin/gsd-t-env-registry.cjs record …`, as the Environments Registry rule in `~/.claude/CLAUDE.md` describes: the map, the vault pointer and the env-var name, never a secret value.

## Step 6: README

No `README.md` → create one: project name, a short description, the stack, how to get started, and a link to `docs/`. An existing README stays as it is.

## Step 7: Existing code

If the project already has code:

1. Build the code graph: `gsd-t graph index`, then confirm `gsd-t graph status` reports the index. Anything else → stop and report it.
2. Run the existing test suite once and record the result in the Decision Log of `.gsd-t/progress.md` as the baseline.

For a deep analysis of the code, the next step is `/gsd-t-scan`.

## Step 8: Report

Tell the user what was created, what was skipped because it already existed, what is left for them (questions from Step 3, the requirements doc), and the next step: fill in `docs/requirements.md` for a new project, or `/gsd-t-scan` for existing code.

$ARGUMENTS
