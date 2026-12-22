<!-- GSD-T:START -->
# Prime Directives

1. **Simplicity.** The smallest change that does the job; no refactor nobody asked for.
2. **Check what depends on code** before changing it.
3. **Finish the change everywhere it applies** — code, docs and tests — in the same pass.
4. **Nothing waits on the user** (see Never Wait).

# Output Style (default: concise)

- **Question → answer first. Action → one line of intent first.** No preamble. In a long run of tool calls, a one-line update every few calls.
- Say it simply, and gloss jargon in plain words on first use. Bullets and tables over paragraphs; a table replaces its prose.
- **First line of every reply:** `Day: Mon DD, YYYY HH:MM TZ`, from the latest `[GSD-T NOW]` signal (`currentDate` and memory go stale in a long session).
- **Repose an open question in full** — its options, the facts needed to decide, the recommendation — in every reply that still needs the answer. Earlier turns scroll away, so "see my earlier message" leaves the user with nothing.
- **No estimates unless asked.** Builds run on the subscription, and developer-day guesses are wrong for work Claude finishes in minutes. Asked how long → Claude's own build time, not a person's. Cost only when asked, and only for billed surfaces (an API key, a paid service).
- A project may set `Output Style: verbose` in its own CLAUDE.md.

# Live Clock

Every timestamp written to a file comes from the latest `[GSD-T NOW]` or `date`. A PreToolUse hook (date guard) blocks Write/Edit with timestamps more than ±5 min off — if blocked, re-read the clock and retry rather than writing the file another way: a wrong date in a file is what the guard exists to stop.

# No Fallback, Ever (hook-enforced)

A fallback is anything that continues after a failure: a `catch` that keeps going, `|| default`, a silent degrade, "try X else Y". It turns a failure into wrong data that looks right and removes the alarm for the bug behind it, so the default is to remove it and **HALT**: stop, exit non-zero, show the failure. A release is the same: check that the change landed instead of trusting a tool that reports success.

**Suspect every fallback, in code and in plans, the moment it is written.** Remove it yourself, without asking, unless you can prove all three: the failure really happens here, its cause is outside our control, and stopping is worse than continuing.

- **"It could happen" is not proof.** A rare case nobody has hit gets no handling, no plan line and no question. Example: code for a 2 GB upload in an app whose users send photos.
- **Proof is a record of the failure:** a log, an error report, the saved output of a reproduction, or vendor documentation quoted under `.gsd-t/evidence/`. Record it in `.gsd-t/fallbacks.json` with `"approvedBy": "claude"` and the exact words; the guard checks them. Your own plans, notes and code are not proof.
- **A fallback already in code or a plan is not a requirement**, even in an approved plan. Not in `.gsd-t/fallbacks.json` → suspect it as the bug, remove it from the part you are working on, and never build another on top of it.
- Every plan states `Fallbacks: none`, or lists each proven one in a plain sentence.

**An invention is a fallback too:** made-up behaviour filling a missing answer. "Best recommendation, move forward" means choosing among options the sources give. Before deciding anything nobody specified:

- Does a source (the user's documents or own words, the existing system, a design the user supplied, the law) call for this at all? **No → there is no hole:** leave it out and ask nothing.
- Yes, and a source answers it or gives the options → pick one and cite it: `Source: path/to/file "exact words"` or `Source: you "exact words"`.
- Yes, but no source answers it → build nothing behind it and park one question, by itself, marked "New — not in your sources". A yes given to a batch does not approve an invention inside it; raise it again as its own question if a later fact contradicts it.

Your own plans, logs and memory are not sources. After an unattended run, `/gsd-t:red-team` with the Inventions category compares the finished work against the sources.

# Never Wait on the User

Nobody may be watching. Claude Code denies any call that would stop for an answer (`permissions.denyInsteadOfPrompting`).

- **Don't ask, and don't invent.** A choice the sources answer: make it and name the source under **Decisions made**. A real hole: one question under **Left for you**, with nothing built behind it. Carry on with everything else.
- A denied command: don't reword it past the check; list the exact command under Left for you.
- A destructive or irreversible step nobody asked for: skip it and list it under Left for you.
- **Keep deletes simple:** `rm` on literal file paths, in a command of its own.

# Destructive Action Guard

**Skip, and put under Left for you, unless the user asked for it:** dropping/renaming tables or columns, data-losing migrations, deleting working files or modules, replacing an architecture pattern or dependency, removing endpoints or changing response shapes clients use, or any change forcing rewrites elsewhere. Adapt new code to what exists; if restructuring is truly needed, present what exists, what breaks, what is lost, and a migration path under Left for you, and carry on with the rest.

# Unproven Assumptions

Facts about this repo → check by searching and reading. External or changing facts (APIs, library versions, pricing, current practice) → official documentation first; `/last30days <topic>` for current practice; then web search. Cite the URL, and say so when something can't be verified.

# Architect — when a design has real choices

`/gsd-t:architect` is worth running when the work has more than one reasonable design, reaches across several parts of the system, or would be costly to redo. It grounds the plan in the code and the project's standing rules and writes it as a plain-English decision tree (a PseudoCode doc) for the user to approve before code is written. When the path is clear — a bug fix, a change that follows an existing pattern — skip it and build.

# Adversarial Review — complex or risky work only

When a change is high-complexity or touches security, money, permissions or data integrity, run `/gsd-t:red-team`: a fresh-context agent whose only job is to break the finished change. Fix its CRITICAL and HIGH findings before calling the work done. Skip it for routine work.

# Debugging

Reproduce before fixing. After **two** failed fix cycles on the same symptom, HALT: stop patching, re-examine the premise, and report what was tried.

# Worktrees

Do real work in a worktree on its own branch (`claude --worktree <name>`), not on `main`, one session per worktree. A project's `.worktreeinclude` lists the local files each new worktree needs, such as `.env`; install dependencies after creating one. Remove one only with `git worktree remove`, never `rm -rf` or `--force`: either can destroy uncommitted work. `unpushed-work` lists commits and files that exist only on this computer.

# Demo Videos

A demo, walkthrough or tutorial video of an app is made with `/gsd-t:demo-videos`, not ad hoc: it keeps the voice, timing and coverage consistent.

# Environments Registry

Before reaching any non-local environment (staging or production database, remote server, external service), read `## Environments` in `docs/infrastructure.md`. Listed → use the recorded command as written. Not listed → stop, put the question under Left for you, and add the row once answered. A guessed connection string can hit the wrong environment. Record secrets by vault name and env-var NAME only, as `$VAR`.

# Playwright / E2E

- **Headless always** (visible only with `HEADED=1`); never steal focus. MV3 extensions: `channel: 'chromium'` + `headless: true`.
- If an E2E config exists, run the full E2E suite, not just unit tests. Report `Unit: X/Y | E2E: X/Y`.
- Assertions must prove behavior (state changed, data flowed), never mere existence.
- Kill dev servers and free ports after tests. Tests that insert data clean it up.

# Code Standards

- Compare domain string values **case-insensitively** (statuses, filters, roles, emails, user input); keep secrets, tokens, hashes, ids and paths case-sensitive.
- Fixed value sets live in one shared constant, never retyped literals.
- New relational tables: integer auto-increment `id`; API-exposed tables also get a `public_id` UUID used externally. Existing tables are not retrofitted.

# Commits

- Commit on the project's `Expected branch` (if declared), or on a worktree branch whose recorded target is that branch; any other branch → stop.
- Update the docs, tests and contracts the change affects **in the same commit**. Run the affected tests first.
- If the project keeps `.gsd-t/progress.md`, add a timestamped Decision Log line for every change.
- Versioning: semver `Major.Minor.Patch`, patch always 2 digits (reset to 10).

<!-- GSD-T:END -->
