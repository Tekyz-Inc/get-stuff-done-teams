# Proof Checks

A model checker (a tool that tries every order of steps) backs the red team wherever a bug depends on timing, and guards GSD-T's own worktree registry lock.

```
A change is handed to the red team
Does the change have steps whose order, repeat or overlap can vary (two writers, a retry, a payment applied twice):
  No: The red team attacks it as it does today
  Yes: The red team writes a small model of those steps
    Does every step in the model point at one real call in the code:
      No: The model is wrong; fix the model before trusting it
      Yes: Run the checker on the code as written and on a deliberately broken copy
        Did the broken copy fail the check:
          No: The check proves nothing; fix the model
          Yes: Did the code as written fail the check:
            Yes: Replay the failing order of steps against the real code
              Did the real code fail the same way:
                Yes: Report it as a bug, told as steps in the code's own words
                No: The model is wrong; fix the model and say what changed
            No: Report what held, the limits of the check, and what was left out
Can the checker run on this machine at all (Java present, pinned download verified):
  No: The report says the timing risk was not model-checked and why
  Yes: Carry on as above
```

---

## What it does today

  A change is handed to the red team
  The red team reads the change and tries orders of steps it can think of
  It reports only the orders it managed to reproduce by hand

It got this way because the red team was written before anyone tried a model checker here. The trial on the worktree registry lock found two real bugs that hand-written tests and three earlier red team rounds had missed: both needed one exact order of steps between two or three writers.

## What changes

  The lock fix and its check join the main branch together
  The check for the lock lives beside the code, with a short guide for the next person who edits the lock
  The red team's State and Money categories gain the model-checking step in the flow above
  Nothing else moves: the red team stays opt-in, stays one fresh agent, keeps its two-round limit

## The rules

- [RULE] true-to-the-code — each step in a model is one real call in the code and names it. Anything the code does in two calls is two steps.
- [RULE] able-to-fail — a check counts only after it has been seen failing on a broken copy of the code it guards.
- [RULE] findings-stay-findings — when the code breaks a rule, report it. Never weaken the rule or the model to get a pass.
- [RULE] replay-before-reporting — a failing order from the checker is a bug only once it is replayed against the real code. This is the red team's existing rule: report only what you reproduced.
- [RULE] honest-about-scope — every result states its limits (how many writers, what was left out). A pass covers the model, not the product.
- [RULE] one-command-rerun — a kept check runs with one command and a pinned, checksum-verified checker.
- [RULE] record-the-commit — a kept check names the files it covers and the commit it was last confirmed against.
- [RULE] no-silent-skip — when the checker cannot run, the report says the timing risk was not model-checked. It never passes quietly.
- [RULE] models-are-proof-not-feature-code — the red team still writes no feature code; a model is a proof script.

## What I confirmed with you

- Build it at this size. Source: you "3) Yes" — answering "ship the lock check with the fix, and add one step to the red team command telling it to model-check (try every order of steps for) ordering, retry and money risks".
- The lock fix goes out. Source: you "2) Include it."
- The red team stays. Source: you "is the red team still necessary?" — answered yes: the checker tests one written rule on a model; the red team finds the missing and wrong rules.
- A checker that cannot run is surfaced, not skipped. Source: /Users/david/.claude/CLAUDE.md "The allowed alternative is a **HALT**: stop loudly"

## Why this shape

- Objective: catch bugs that need one exact order of steps, which hand-written tests and reviewers rarely reach.
- Conflict: none. The red team keeps its rules; the new step uses its existing "report only what you reproduced" rule as the replay step.
- Reuse: the trial's model, run script and guide for the lock are kept as they are. The method is Lauren Tan's published skill; its rules are the rules above.
- Simplicity: one paragraph in one command file plus files that already exist. A new command, a hook or a shipped template would each add a moving part nobody asked for.
- Duplication: none. No other check of this kind exists in the package.
- Risk: a wrong model gives a false pass or a false alarm. The broken-copy step catches the first; the replay step catches the second.
- No fallback: a missing checker is reported, not worked around.
- Left out on purpose: checking code line by line for every input. No tool does that for JavaScript; the method's own text says to use generated-input tests there, and nothing here asks for them.

## Where it lives

- `commands/gsd-t-red-team.md` — categories 3 (State) and 5 (Money and data integrity), plus the model-checking paragraph in the agent's rules.
- `bin/gsd-t-worktree-lifecycle.cjs` — `updateRegistry`, `tryLock` (the lock fix: `clearIfOrphaned` and `pidAlive` removed).
- `verification/worktree-registry-lock/` — `RegistryLock.tla`, `check.sh`, the three `.cfg` files, `replay-in-code.cjs`, `stress-in-code.cjs`.
- `.claude/skills/verify-worktree-registry-lock/SKILL.md` — the guide for the next edit to the lock.
- Checker: TLA+ tools 1.7.4 (`tla2tools.jar`), sha256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`. Repo only; not in the npm package (`package.json` `files`).
