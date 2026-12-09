---
argument-hint: [commit message]
---

# Check in updated files to GitHub

Automatically stage, commit, and push all updated files to GitHub with automatic version bumping.

## Instructions

1. Run `git status` to see what files have changed
2. If there are no changes, inform the user and stop
3. Run `git diff` to review the changes
4. Apply the Commits rules in `~/.claude/CLAUDE.md` and any pre-commit checklist in the project's own `CLAUDE.md` — update the affected docs, tests and contracts before proceeding

### Version Bump (Automatic)

5. Determine the version bump type from the nature of the changes:
   - **patch** (default): Bug fixes, doc updates, refactors, minor improvements, cleanup
   - **minor**: New features, new commands, new capabilities
   - **major**: Breaking changes, major rework, incompatible API changes
6. Read the current version from the project's version file: the one its `CLAUDE.md` names, else `package.json`, `pyproject.toml`, `Cargo.toml` or (browser extensions) `manifest.json`
7. Bump the version according to the determined type:
   - **patch**: increment patch by 1 (e.g., `2.24.10` → `2.24.11`)
   - **minor**: increment minor, reset patch to **10** (e.g., `2.24.11` → `2.25.10`)
   - **major**: increment major, reset minor to 0, reset patch to **10** (e.g., `2.24.11` → `3.0.10`)
   - **Patch numbers are always 2 digits (≥10).** After any minor/major reset, start at 10, never 0 or 1.
8. Update the version in that same file
9. If `.gsd-t/progress.md` exists, check for a `## Version` line and update it (or add one after the `## Date` line)

### Release Notes

10. If `CHANGELOG.md` exists in the project root, prepend an entry for this version:
    - Use the format: `## [X.Y.Z] - YYYY-MM-DD` followed by `### Added`, `### Changed`, `### Fixed`, or `### Removed` subsections as appropriate
    - Summarize the changes in 1-3 bullet points per subsection
    - Place the new entry directly after the file header (before any existing version entries)

### Commit and Push

11. Stage the changes that belong to this work, by path (`git add <paths>`), including the version bump and changelog. Leave out logs, runtime files and anything unrelated that `git status` shows; if the project's `CLAUDE.md` forbids `git add -A`, that rule already says so
12. Create a commit with a descriptive message summarizing the changes. Include `(vX.Y.Z)` at the end of the first line. Example: `fix: resolve branch guard edge case (v2.3.11)`
13. Push to origin with `git push`
13b. Run `gsd-t worktrees release-check`. It pushes every other local branch with commits not on the remote, and exits 1 on a failed push or on an integration branch (one other branches merge into) ahead of `main` with no recorded reason. Exit 1 → HALT and show its output; to keep such a branch off `main` on purpose, the user records why with `gsd-t worktrees set <branch> --reason "…"`.
14. Confirm success to the user, including the old → new version

Use the standard commit message format with Co-Authored-By line.
