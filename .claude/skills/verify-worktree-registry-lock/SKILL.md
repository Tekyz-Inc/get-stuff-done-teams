---
name: verify-worktree-registry-lock
description: "Model-check the lock around .gsd-t/worktrees.json. Use before finishing any change to updateRegistry, tryLock, clearIfOrphaned, pidAlive, readRegistry or writeRegistry in bin/gsd-t-worktree-lifecycle.cjs, or when the test 'registry: parallel writers all land (lock)' fails."
---

# Verify the worktree registry lock

Several `gsd-t` processes can record a worktree at the same moment. A model checker (a tool that tries every order of steps) checks two rules over every interleaving of their file calls.

| Rule | In plain words | Harm if broken |
|---|---|---|
| 1 `NoLostEntry` | Every recorded entry stays recorded. | A worktree vanishes from the registry, so the audit and the orphan warnings never see it. |
| 2 `NoSpuriousFailure` | A writer never fails just because the lock was busy. | `pick-worktree` exits with an error after the worktree was already created. |

Rule 1 comes from the comment on `updateRegistry`; rule 2 from the test, which rejects any writer that exits non-zero.

## Run

```
JAVA=/opt/homebrew/opt/openjdk@21/bin/java verification/worktree-registry-lock/check.sh
```

Omit `JAVA=` when `java` on PATH works. The script downloads the pinned checker (TLA+ tools 1.7.4, checksum-verified) on first use. Exit 0: both rules hold. Exit 1: a rule is violated. Exit 2: the check itself could not run.

## What it covers

- File: `bin/gsd-t-worktree-lifecycle.cjs` — `updateRegistry`, `tryLock`, `clearIfOrphaned`, `pidAlive`, `writeRegistry`.
- Model: `verification/worktree-registry-lock/RegistryLock.tla`. Each action is one file-system call in that code and names it in its comment.
- **Last confirmed against the code at commit `ba6edc16`.** If `git log ba6edc16.. -- bin/gsd-t-worktree-lifecycle.cjs` shows changes to those functions, re-read the model against the code before trusting a result. Move this commit forward only after confirming the model describes the code at the new commit.

## Bounds and what is left out

- 3 writers for the code as written, 4 for the control variant. One registry, one machine.
- Not modelled: a writer killed while holding the lock, the 10 s wait limit, the 60 s stale-lock rule, pid reuse, network file systems.
- A pass covers the model within these bounds, not the whole tool.

## Known findings at `ba6edc16` (the check exits 1 until the code changes)

1. **Rule 2, two writers.** A holds the lock. B fails to create it, sees it exists (`existsSync`), A unlocks, B reads it (`readFileSync`) and dies with `ENOENT`. `statSync` and `unlinkSync` in `clearIfOrphaned` have the same gap.
2. **Rule 1, three writers.** B reads A's pid from the lock. A unlocks and exits. C creates the lock and reads the registry. B finds A dead and deletes the lock, which is now C's. B locks, reads, writes. C writes its older copy: B's entry is gone and B exited 0.

`replay-in-code.cjs` reproduces both in the real code. `stress-in-code.cjs <tool> 12 25` runs real parallel writers with nothing patched.

## Reading a result

- **A rule VIOLATED after your change:** open the trace file the script names. Each state shows `pc` (where each writer is) and `lock`. Tell it as steps in the code's words, as above. If the path is possible in the code, it is a bug: report it; do not weaken the rule or the model.
- **Model error instead of a bug:** the trace uses a step the code cannot take (for example two file calls the code now makes as one). Fix the model, and say what you changed.
- **Control variant fails (exit 2):** the model is wrong; the variant without `clearIfOrphaned` must hold.
- **Intended change to the lock:** change the model's actions to match the new file calls, rerun, then update "Known findings" and the commit above.
- **Prove the check still bites:** set `ClearOrphans = TRUE` in `no-orphan-clearing.cfg`; it must report a violation. Revert.
