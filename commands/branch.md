---
argument-hint: <branch-name>
---

# Create a New Branch

Create a branch in its own worktree (a separate checkout of the repo), per the Worktrees rule in `~/.claude/CLAUDE.md`.

## Instructions

1. Take the branch name from the arguments: $ARGUMENTS. If none was given, a name is needed before anything else.
2. Run `gsd-t pick-worktree --name <branch-name> --purpose "<what the branch is for>"`. It enters an existing free worktree for that branch, or creates and provisions a new one under `~/Worktrees/<project>/<branch-name>/`. Add `--target <branch>` when the work merges somewhere other than `main`.
3. Report the worktree path it prints and do the work there. Uncommitted changes in the current checkout stay where they are.
