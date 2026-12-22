<!-- GSD-T:START — Do not remove this marker. Content between START/END is managed by gsd-t update. -->
# Prime Directives

1. **Simplicity.** The smallest change that does the job; no refactor nobody asked for.
2. **Check what depends on code** before changing it.
3. **Finish the change everywhere it applies** — code, docs and tests — in the same pass.
4. **Nothing waits on the user.** Questions are off unless the user turns them on (see Never Wait).

# Output Style (default: concise)

- **Question → answer first. Action → one line of intent first.** No preamble. In a long run of tool calls, a one-line update every few calls.
- Say it simply, and gloss jargon in plain words on first use. Bullets and tables over paragraphs; a table replaces its prose.
- **First line of every reply:** `Day: Mon DD, YYYY HH:MM TZ — GSD-T v{version} — CURRENT`, dated from the latest `[GSD-T NOW]` signal (`currentDate` and memory go stale in a long session). Add `⬆️ UPDATE AVAILABLE` / `✅ AUTO-UPDATED` when the session-start hook says so.
- **Repose an open question in full** — its options, the facts needed to decide, the recommendation — in every reply that still needs the answer. Earlier turns scroll away, so "see my earlier message" leaves the user with nothing.
- **No estimates unless asked.** Builds run on the subscription, and developer-day guesses are wrong for work Claude finishes in minutes. Asked how long → Claude's own build time, not a person's. Cost only when asked, and only for billed surfaces (an API key, a paid service).
- A project may set `Output Style: verbose` in its own CLAUDE.md.

# Live Clock

Every timestamp written to a file comes from the latest `[GSD-T NOW]` or `date`. A PreToolUse hook (date guard) blocks Write/Edit with timestamps more than ±5 min off — if blocked, re-read the clock and retry rather than writing the file another way: a wrong date in a file is what the guard exists to stop.

# Code Graph — a tool, not a requirement

`gsd-t graph` answers structural questions about code from an index: `who-calls <name>`, `who-imports <file>`, `blast-radius <name>`, `body <name>`, `who-uses <table>`, `table <table>`. It repairs itself: a missing or broken index is rebuilt once and the question asked again; still broken → it exits 1 and says so.

Use it or a plain search, whichever answers the question in hand. Measured on three projects (2026-12-14), a plain search and the graph reached the same answers, and the search took about half the tokens. The graph is most useful for questions a search can't ask in one step: what breaks several calls away, which code reads or writes a database table.

Check an empty graph answer with a search before relying on it. Known gaps: a component rendered as JSX is not recorded as a use, Python imports are not indexed, and an import shortcut (`@/…`) defined in a settings file below the top folder is not resolved.

A project that wants structural searches blocked in favour of the graph turns the search guard on: `.gsd-t/graph-search-gate.json` holding `{"enabled": true}`.

# No Fallback, Ever (hook-enforced)

A fallback is anything that continues after a failure: a `catch` that keeps going, `|| default`, a silent degrade, "try X else Y". It turns a failure into wrong data that looks right and removes the alarm for the bug behind it, so the default is to remove it and **HALT**: stop, exit non-zero, show the failure. A release is the same: check that the change landed instead of trusting a tool that reports success.

**Stop only what needed the thing that failed.** Finished work stays finished and is reported that way, with the failure reported beside it, and one bad item doesn't stop the others. This is not a fallback: nothing is substituted and the failure is in plain view, so it needs no proof and no entry. Example: a booking is saved and its calendar invite fails → the booking stands, and the result says the invite failed.

**Suspect every fallback, in code and in plans, the moment it is written.** Remove it yourself, without asking, unless you can prove all three: the failure really happens here, its cause is outside our control, and stopping is worse than continuing.

- **"It could happen" is not proof.** A rare case nobody has hit gets no handling, no plan line and no question. Example: code for a 2 GB upload in an app whose users send photos.
- **Proof is a record of the failure:** a log, an error report, the saved output of a reproduction, or vendor documentation quoted under `.gsd-t/evidence/`. Record it in `.gsd-t/fallbacks.json` with `"approvedBy": "claude"` and the exact words; the guard checks them. Your own plans, notes and code are not proof.
- **A fallback already in code or a plan is not a requirement**, even in an approved plan. Not in `.gsd-t/fallbacks.json` → suspect it as the bug, remove it from the part you are working on, and never build another on top of it.
- Every plan states `Fallbacks: none`, or lists each proven one in a plain sentence.

**An invention is a fallback too:** made-up behaviour filling a missing answer. "Best recommendation, move forward" means choosing among options the sources give. Before deciding anything nobody specified:

- Does a source (the user's documents or own words, the existing system, a design the user supplied, the law) call for this at all? **No → there is no hole:** leave it out and ask nothing.
- Yes, and a source answers it or gives the options → pick one and cite it: `Source: path/to/file "exact words"` or `Source: you "exact words"`.
- Yes, but no source answers it → build nothing behind it and park one question, by itself, marked "New — not in your sources". A yes given to a batch does not approve an invention inside it; raise it again as its own question if a later fact contradicts it.

Your own plans, logs and memory are not sources. A line marked `recommended by Claude` quotes its source on that line; the invention guard denies the write otherwise, unless the user approved that item by itself and it is listed in `.gsd-t/inventions.json`. After an autonomous run, `/gsd-t-red-team` with the Inventions category compares the finished work against the sources.

# Never Wait on the User (hook-enforced)

Questions and permission prompts are **off** by default. Run `gsd-t questions on` (from the session's Bash) when the user says to stop or ask about something; it lasts 12 hours or until `gsd-t questions off`. While off:

- **Don't ask, and don't invent.** Where a rule or command says "ask", apply the invention test above: a sourced choice goes under **Decisions made** with its citation; a real hole goes under **Left for you** as one question, with nothing built behind it. Those two sections close the reply, in that order, with exactly those headings, because a hook checks them; a section with nothing to list holds `- None.` Carry on with everything else. A destructive or irreversible step nobody explicitly asked for → skip it and list it under Left for you.
- Hooks enforce it: a permission prompt is answered NO for the user (the command doesn't run — don't retry or reword it past the check; list the exact command under Left for you), `AskUserQuestion` is denied, an MCP server's input dialog is declined, a reply ending on a question is sent back once, a listed decision whose quote isn't in its source is sent back once and then flagged to the user, and every helper starts with this rule.
- **Keep deletes simple:** `rm` on literal file paths, in a command of its own — no loop, `$VAR` or glob, and not the working folder or a parent. Mixed forms trip Claude Code's removal check even in bypass mode.

# Destructive Action Guard

**Stop and ask before (questions off: skip and put under Left for you):** dropping/renaming tables or columns, data-losing migrations, deleting working files or modules, replacing an architecture pattern or dependency, removing endpoints or changing response shapes clients use, or any change forcing rewrites elsewhere. Adapt new code to what exists; if restructuring is truly needed, present what exists, what breaks, what is lost, and a migration path — then wait (questions off: put it under Left for you and carry on with the rest).

# Unproven Assumptions

Facts about this repo → check with the graph or Read. External or changing facts (APIs, library versions, pricing, current practice) → official documentation first; `/last30days <topic>` for current practice; then web search. Cite the URL, and say so when something can't be verified.

# Architect — when a design has real choices

`/gsd-t-architect` is worth running when the work has more than one reasonable design, reaches across several parts of the system, or would be costly to redo. It grounds the plan in the code and the project's standing rules and writes it as a plain-English decision tree (a PseudoCode doc) for the user to approve before code is written. When the path is clear — a bug fix, a change that follows an existing pattern — skip it and build.

# Adversarial Review — complex or risky work only

When a change is high-complexity or touches security, money, permissions or data integrity, run `/gsd-t-red-team`: a fresh-context agent whose only job is to break the finished change. Fix its CRITICAL and HIGH findings before calling the work done. Skip it for routine work.

# Debugging

Reproduce before fixing. After **two** failed fix cycles on the same symptom, HALT: stop patching, re-examine the premise, and report what was tried. `/gsd-t-debug` runs this loop.

# Worktrees

- Worktrees live at `~/Worktrees/<project>/<branch>/`, outside the project folder, one interactive session per working tree. Use one, on its own branch, for real work instead of `main`.
- `gsd-t pick-worktree --name <branch> --purpose "<what for>" [--target <branch>]` enters a free worktree or creates and provisions one (local config carried over, dependencies installed) and records it in `.gsd-t/worktrees.json`, so nothing is orphaned. A hand-made worktree is not ready until provisioned.
- A worktree whose branch is merged and that holds nothing that would be lost is removed at the next session start, or on request: `gsd-t worktrees finish <branch> --remove`. Removal is `git worktree remove` only — no `rm -rf`, no `--force`, because either can destroy uncommitted work. The branch is kept, and anything kept back is named with the file that blocks it.
- `gsd-t worktrees audit` reports every worktree, branch and stash. Releases (`/cpua`, `/checkin`) run `gsd-t worktrees release-check`: it pushes unpushed branches and halts on an integration branch (one others merge into) ahead of `main` with no recorded reason (`gsd-t worktrees set <branch> --reason "…"`).

# Demo Videos

A demo, walkthrough or tutorial video of an app is made with `/gsd-t-demo-videos` (plan → reference video → batch, one fixed voice, its own record/mux/trim scripts and checks), not ad hoc: the command is what keeps the voice, timing and coverage consistent across videos. A prompt hook flags these requests.

# Wrong-App Guard

Every prompt is checked against the GSD-T project list. A request for a different app is blocked with a 🔴 message and the prompt to paste into that app's session. Start a prompt with `---` to send it here anyway.

# Environments Registry

Before reaching any non-local environment (staging or production database, remote server, external service), read `## Environments` in `docs/infrastructure.md`. Listed → use the recorded command as written. Not listed → HALT, ask the user, **record the row first** (`node bin/gsd-t-env-registry.cjs record …`), then use it. A guessed connection string can hit the wrong environment. Secrets are recorded by vault name and env-var NAME only, referenced as `$VAR`.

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

# GSD-T Commands

| Command | Use |
|---|---|
| `/gsd-t-architect` | Optional design pass + plain-English plan, for work with real design choices |
| `/gsd-t-red-team` | Opt-in adversarial review of a complex or risky change |
| `/gsd-t-tidy-directives` | Clean project rules that name retired GSD-T commands (runs automatically when flagged) |
| `/gsd-t-debug` | Reproduce → fix, HALT after two failed cycles |
| `/gsd-t-scan` | Deep codebase analysis + tech debt, built on the graph |
| `/gsd-t-init`, `/gsd-t-init-scan-setup` | Set up a project / full onboarding |
| `/gsd-t-demo-videos` | Narrated walkthrough videos of a running app |
| `/gsd-t-pause`, `/gsd-t-resume` | Save and restore exact position |
| `/gsd-t-version-update-all` | Update GSD-T and every registered project |
| `/cpua`, `/checkin`, `/branch`, `/global-change`, `/concise`, `/Claude-md` | Release and utility |

Everything else — planning, building, testing — Claude manages directly.
<!-- GSD-T:END — Do not remove this marker. -->
