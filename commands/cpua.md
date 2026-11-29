# CPUA — Commit, Publish, Update All

You are running the GSD-T release flow: commit pending in-tree changes, bump the version, publish to npm, tag the release, push to origin, and propagate to all registered projects.

This is a **scoped release command** — only run in the GSD-T source repo (`/Users/david/projects/GSD-T` or whichever directory hosts `package.json` with `"name": "@tekyzinc/gsd-t"`). If invoked elsewhere, abort with a clear error.

## Step 0: Verify scope

```bash
node -e "
const pkg = require('./package.json');
if (pkg.name !== '@tekyzinc/gsd-t') {
  console.error('ERROR: /cpua must be run from the GSD-T source repo. Current dir is not @tekyzinc/gsd-t.');
  process.exit(1);
}
console.log('Scope OK — releasing', pkg.name, 'v' + pkg.version);
"
```

If this exits non-zero, stop and tell the user.

## Step 1: Pre-flight checks

Before staging anything:

1. **Run the test suite.** A failing suite blocks the release. Show the result count.
   ```bash
   npm test 2>&1 | tail -10
   ```
2. **Show the pending changes** so the user can scan what's about to be committed:
   ```bash
   git status -s
   git diff --stat
   ```
3. **Decide the version bump** based on the nature of changes (semver per `~/.claude/CLAUDE.md` § Versioning):
   - **Patch** (`x.y.10` → `x.y.11`) — bug fix, doc fix, minor improvement
   - **Minor** (`x.y.zz` → `x.(y+1).10`) — new feature, new capability, behavior addition
   - **Major** (`x.y.zz` → `(x+1).0.10`) — breaking change, major rework
   - Patch numbers always ≥ 10 (per the patch-2-digit convention).
   
   If the bump is ambiguous (e.g., the changes mix bug fix + new feature), ask the user which they want; default to the higher bump if the user doesn't answer immediately.

4. **Stop if any of these are true:**
   - Test suite has failures
   - Working tree is clean (nothing to commit — tell user "nothing to release")
   - Current branch is not `main` (warn user; ask before proceeding)
   - There are unstaged changes outside the GSD-T scope (e.g., `.gsd-t/.unattended/run.log`, `.gsd-t/headless-*.log`, `.gsd-t/events/*.jsonl`) — these are runtime noise and should NOT be committed. Stage explicitly by file, never `git add -A`.

## Step 2: Stage, version-bump, and update CHANGELOG + progress.md

1. **Stage only relevant files explicitly** — `git add path1 path2 ...`. Never `git add -A` or `git add .` (would scoop up runtime logs).
2. **Bump `package.json`** version to the new value.
3. **Add a CHANGELOG entry** at the top, immediately under the header. Use this format:
   ```markdown
   ## [NEW_VERSION] - YYYY-MM-DD
   
   ### {Added|Fixed|Changed|Removed} — {one-line summary}
   
   {2-4 sentences explaining what + why. Bullet the file-level changes.}
   
   - `path/to/file`: {what changed}
   - `path/to/test`: {regression test added if applicable}
   
   {migration note if any}
   ```
   Use the live system clock for the date — pull from `[GSD-T NOW]` or `node -e "console.log(new Date().toISOString().slice(0,10))"`. Never use `currentDate`.
4. **Append a Decision Log entry** to `.gsd-t/progress.md` under `## Decision Log`. Format:
   ```
   - YYYY-MM-DD HH:MM: [tag] {summary} (vNEW_VERSION) — {what changed and why}.
   ```
   Tag is one of: `[fix]`, `[feature]`, `[refactor]`, `[docs]`, `[chore]`, `[release]`.
5. **Update `.gsd-t/progress.md` header** — bump the `## Date:` to today and `## Version:` to NEW_VERSION.
6. **Stage** the CHANGELOG and progress.md changes too.

## Step 3: Commit

```bash
git commit -m "$(cat <<'EOF'
{type}({scope}): {short summary} (v{NEW_VERSION})

{2-3 sentences explaining the change and motivation.}

- {file}: {change}
- {file}: {change}

Suite: N/N pass.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

`{type}` is `fix` | `feat` | `chore` | `docs` | `refactor` per the convention seen in `git log --oneline`. `{scope}` is a short module/area identifier (e.g., `install`, `banner`, `parallel`).

## Step 4: Tag and push

```bash
git tag v{NEW_VERSION}
git push origin main --tags
```

If push fails (auth, network, conflict), surface the error and stop — do NOT publish a version that's not in origin.

Then push every other branch and check integration branches:

```bash
gsd-t worktrees release-check
```

It pushes each local branch holding commits that are on no remote, and exits 1 when a push fails or an integration branch (one other branches merge into) is ahead of `main` with no recorded reason. Exit 1 → HALT before publishing and show its output. To keep an integration branch off `main` on purpose, the user records why: `gsd-t worktrees set <branch> --reason "…"`.

## Step 5: GitHub publishes to npm

Never run `npm publish` from this machine: npm requires the account owner to approve every local publish with a security key. The tag pushed in Step 4 starts `.github/workflows/publish.yml`, which npm trusts to publish with no token and no approval (trusted publishing). Wait for it — as ONE Bash call with `run_in_background: true`:

```bash
sleep 20
RUN=$(gh run list --workflow publish.yml --branch v{NEW_VERSION} --limit 1 --json databaseId --jq ".[0].databaseId")
[ -n "$RUN" ] || { echo "HALT: no publish run started for v{NEW_VERSION}"; exit 1; }
gh run watch "$RUN" --exit-status || { gh run view "$RUN" --log-failed | tail -40; echo "HALT: the publish run failed"; exit 1; }
[ "$(npm view @tekyzinc/gsd-t@{NEW_VERSION} version)" = "{NEW_VERSION}" ] || { echo "HALT: the run passed but npm does not list {NEW_VERSION}"; exit 1; }
```

If it halts:
- Tests failed in the run → fix, then release a new patch version (never move a pushed tag)
- npm refused the workflow (trusted publisher missing or changed) → the account owner re-adds it on npmjs.com: package → Settings → Trusted Publisher → GitHub Actions → `Tekyz-Inc` / `get-stuff-done-teams` / `publish.yml`
- Version already published → the bump was wrong; redo Step 2 with a higher version
- To publish an existing tag again after a fix on the npm side: `gh workflow run publish.yml -f tag=v{NEW_VERSION}`

## Step 6: Update global install + propagate to projects

Run this whole block as ONE Bash call with `run_in_background: true`, after Step 5 has ended — the tarball wait takes about 5 minutes, and the build-speed guard blocks a foreground wait loop over a minute. You are notified when it ends; then read its output.

```bash
G="$(npm root -g)/@tekyzinc/gsd-t"
# 1. Install by TARBALL URL, not by version spec. Right after `npm publish`, npm keeps
#    the pre-publish package listing cached and `@tekyzinc/gsd-t@{NEW}` returns ETARGET
#    for minutes while `npm view` already shows the version (v5.17.14, 2026-09-03).
#    The tarball URL bypasses the cached listing and is deterministic.
# 1b. WAIT until the registry actually SERVES the tarball, then CLEAR npm's cached listing.
#    v5.20.10 (2026-09-17): `npm publish` printed "+ @tekyzinc/gsd-t@5.20.10" and `npm view`
#    showed it, but the tarball URL 404'd for ~4 minutes. Worse, npm's cached package
#    listing still said latest = the PREVIOUS version, so `gsd-t update-all` (which runs
#    `npm install -g @tekyzinc/gsd-t@latest`) DOWNGRADED the global, handed off to the old
#    binary, and that binary rewrote ~/.claude/commands and 34 projects with the old release
#    — twice. Poll the tarball, then clean the cache, then install. Never skip either.
for i in $(seq 1 60); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' "https://registry.npmjs.org/@tekyzinc/gsd-t/-/gsd-t-{NEW_VERSION}.tgz")" = "200" ] && break
  sleep 10
done
[ "$(curl -s -o /dev/null -w '%{http_code}' "https://registry.npmjs.org/@tekyzinc/gsd-t/-/gsd-t-{NEW_VERSION}.tgz")" = "200" ] || { echo "HALT: tarball still 404 after 10 min"; exit 1; }
npm cache clean --force
npm install -g "https://registry.npmjs.org/@tekyzinc/gsd-t/-/gsd-t-{NEW_VERSION}.tgz"
# 2. VERIFY ON DISK — never trust npm's exit code for this step. On v5.17.13 `npm install -g`
#    reported success and left the OLD version in place; `update-all` then ran from the
#    stale global, told 32 projects they were "already current", and overwrote a
#    hand-patched project file with the old build.
ON_DISK=$(node -p "require('$G/package.json').version")
if [ "$ON_DISK" != "{NEW_VERSION}" ]; then
  echo "global install is $ON_DISK, expected {NEW_VERSION} — removing and reinstalling"
  npm uninstall -g @tekyzinc/gsd-t; rm -rf "$G"; npm cache clean --force
  npm install -g "https://registry.npmjs.org/@tekyzinc/gsd-t/-/gsd-t-{NEW_VERSION}.tgz"
  ON_DISK=$(node -p "require('$G/package.json').version")
  [ "$ON_DISK" = "{NEW_VERSION}" ] || { echo "HALT: global install still $ON_DISK"; exit 1; }
fi
# 3. Refresh the HOME install (commands + ~/.claude/.gsd-t-version) BEFORE propagating.
#    v5.18.10 (2026-09-03): with the version file still on the old number, `update-all`
#    reported all 33 projects "already current", copied nothing, and the global package
#    was found back on the old version afterwards. `gsd-t install` writes the version
#    file and the command files; only then does update-all see the new release.
gsd-t install 2>&1 | tail -5
[ "$(cat ~/.claude/.gsd-t-version)" = "{NEW_VERSION}" ] || { echo "HALT: ~/.claude/.gsd-t-version did not advance"; exit 1; }
# 4. Prove `@latest` now resolves to the NEW version (update-all installs `@latest`; a stale
#    listing here is the downgrade path — since v5.20.11 update-all HALTS on a downgrade
#    instead of handing off, but do not rely on the halt: check first).
[ "$(npm view @tekyzinc/gsd-t dist-tags.latest)" = "{NEW_VERSION}" ] || { echo "HALT: registry latest is not {NEW_VERSION}"; exit 1; }
# 5. Propagate, then prove the global is STILL the new version and a NEW file reached a project.
gsd-t update 2>&1 | tail -30
[ "$(node -p "require('$G/package.json').version")" = "{NEW_VERSION}" ] || { echo "HALT: global package reverted during update"; exit 1; }
```

Never `npm update -g` (npm rejects it for legacy version strings like `3.19.00`). After `gsd-t update`, prove propagation by `ls`/`grep` of one NEW or CHANGED file in a real registered project — the "copied N tool(s)" line is a report, not proof. Note: `gsd-t update` also overwrites `~/.claude/commands/*.md` from the package, so THIS file's source of truth is `commands/cpua.md` in the GSD-T repo; an edit made only in `~/.claude/commands/` is lost on the next propagation.

## Step 7: Report

Print a concise summary:

```
✅ CPUA complete — v{OLD} → v{NEW}

  Commit:    {short_sha} {commit message subject}
  Tag:       v{NEW}
  Pushed:    origin/main + tags
  npm:       @tekyzinc/gsd-t@{NEW} published
  Global:    {old global version} → v{NEW}
  Projects:  N updated, M already current

Test suite: N/N pass — zero regressions.
```

If anything failed, surface the specific step + error and tell the user what to do next.

## Behavior

- **Always interactive on the version bump decision** — unless the user pre-specified the bump in `$ARGUMENTS` (e.g., `/cpua patch` or `/cpua minor`).
- **Never `git add -A`** — explicitly stage by file. Runtime logs and event streams stay out.
- **Never amend commits** — if anything goes wrong post-commit, create a new commit. (Per global CLAUDE.md.)
- **Never skip Step 1 pre-flight** — a broken release worse than a delayed one.
- **Always use the live system clock** for CHANGELOG and progress.md dates — `[GSD-T NOW]` or `node -e "..."`.

$ARGUMENTS

## Auto-Clear

All work is committed and propagated. Execute `/clear` to free the context window for the next command.
