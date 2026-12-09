# Contract: progress.md File Format (v6)

## Owner
GSD-T framework. Written by `gsd-t init` from `templates/progress.md`; kept up by the session and by `/checkin` and `/cpua`.

## File Location
`.gsd-t/progress.md`

## Sections

| Section | Content | Who writes it |
|---|---|---|
| `## Project:` | project name | `gsd-t init` |
| `## Version:` | `Major.Minor.Patch`, patch always two digits | `/gsd-t-init` Step 4, then `/checkin` and `/cpua` on every release |
| `## Status:` | one line of free text | the session |
| `## Date:` | `YYYY-MM-DD HH:MM TZ`, local time | `gsd-t init`, then each release |
| `## Contracts` | the files in `.gsd-t/contracts/` | the session, as contracts are written |
| `## Blockers` | open blockers, each with found date, what was tried, status | the session |
| `## Decision Log` | one line per change: `- YYYY-MM-DD HH:MM: [tag] what changed and why` | every commit that changes behaviour |
| `## Session Log` | date, session number, what was accomplished | the session |

Tags in the Decision Log: `[fix]`, `[feature]`, `[refactor]`, `[docs]`, `[chore]`, `[release]`.

## Readers

- `bin/gsd-t-claude-md-changelog.cjs` reads `## Version:` as the project's version.
- `scripts/gsd-t-date-guard.js` checks timestamps written to this file against the live clock.
- `/gsd-t-resume` and `/gsd-t-pause` read it for the current position.

## History

Projects created before v6.9.10 also carry Current Milestone, Completed Milestones, Domains and Integration Checkpoints sections. Nothing in v6 reads or writes them. The v5 contract is in `.gsd-t/contracts-archive/progress-file-format-v5.md`.
