# RT.U3-0 - Overview: Apps

**Goal:** an HTML page an agent made becomes a small app that works (a timer, a dashboard), stays fresh, may ask a model within a limit, and can reach nothing by itself.
**Read first:** `docs/design/v2/prototype/make.js` (Apps) and `chat.js` ("Save as app"); `docs/design/v2/README.md`; `http/page-view.ts`; `docs/briefs/RT.U1-0-overview.md`, `RT.R5-0-overview.md`; RT-runtime 5, 6, 7.5; AGENTS.md; CLAUDE.md; DECISIONS 189-198.
**Words:** _app_: a page with a name, versions and settings. _Version_: one HTML text that never changes. _Data_: a piece of JSON the page is given, renewed without a new version. _Preview_: today's look at an HTML file; it runs no scripts and stays as it is.
**The idea:** an app's scripts run, but only in a frame without an origin, under a policy that allows no address, and only scripts Score has seen and marked. The one way in or out is a message channel whose every message Score checks.

## What the person sees when it is done
- An HTML file in the panel has "Save as app". "Apps" in the rail shows the grid of the prototype: small pictures, name, chat, version, "Refreshes" or "Static", "Asks a model".
- An app opens large, with App and Settings, and "Change it by asking", which opens the maker's Direct chat.
- Settings as in the prototype: keeping it fresh, asking a model with a daily limit, versions and going back, delete.
- An app that tries to reach the internet simply can't. In a tab of its own it is a still page without scripts.

## Tasks
| Task | Owns | Who | Size | Review, and why | Starts after |
|---|---|---|---|---|---|
| 1 Proof | The frame, shown to be closed in a real browser | Lead | 2 h | full: security | **now** |
| 2 Foundation | Contract, migration | Lead | 1 h | full: migration | 1 passed; RT.R6-1 merged |
| 3 Store and versions | Rows, routes, "Save as app" on the server | Agent | 2 h | full: stored data | 2 |
| 4 Messages | Channel, checks, limits | Agent | 1.5 h | full: hostile input | 1, 2 |
| 5 Fresh data | Jobs, tools of agents | Agent | 2 h | full: starts paid work alone | 3 |
| 6 Asks a model | One call, its limit, its cost | Agent | 2 h | full: money | 3 |
| 7 Screens | Grid, app, settings, panel button | Agent | 2.5 h | full: protected surface | 3, 4 |
| 8 Join | Rail, wiring, sample, e2e | Lead | 1.5 h | full: all of it | 5-7 |

**Task 1 can end RT.U3 here.** If one way out stays open, nothing else of U3 is built and the owner decides with the finding in hand.
**Side by side:** 3 and 4; then 5, 6 and 7. **Critical path:** 1, 2, 3, 7, 8: 9 h of size.
**Reviews, by a fresh Opus 5.6 session after the fixes:** A = 1 alone, before 2 is built on it; B = 2-8.

## Who touches which existing file
A path appears once. `docs/CODEMAP.md`, the two ledgers and the counts in the static checks: **coders report the lines, the lead adds them.**

| File (under `apps/server/src/` unless it says more) | Task |
|---|---|
| `http/web-assets.ts` (`frame-src 'self'`) | 1 |
| `packages/contract/src/{stream,index}.ts`, `docs/API-CONTRACT.md`, the migration | 2 |
| none (new files only) | 3, 4, 6 |
| `mcp/handlers/{index,types,rights}.ts`, `runtimes/score/tools/own-tools.ts` | 5 |
| `apps/web/src/bold/BoldWorkbenchFile.tsx`, `apps/web/src/themes/protected-surfaces.ts`, `apps/web/src/styles/protected.css` | 7 |
| `apps/web/src/App.tsx`, `bold/bold-links.ts`, `bold/shell/{rail-items.ts,RailIcon.tsx}`, `bold-shell-model.ts`, `app-routes-collaboration.ts`, `start-server*.ts` | 8 |

U2-3 edits the same handler files as task 5, and U2-6 the same as task 8: the later one starts when the other is merged.
**Reused:** `page-view.ts` (the page around a page, `quiet`), the media store's reading, `domain/repeating/` and recipe schedules, `runtimes/score/read-reply.ts`, prices, spend, Direct chats, `file-kind.ts` (`hasScripts`).

## Contradictions and gaps, and what these briefs do
1. **PLAN has no RT.U3.** Proposed "Done when": _the proof of task 1 passes; in fake mode a timer from a chat is saved as an app and counts, a dashboard gets new data from a job, asks a model until its limit stops it, goes back a version, and none of 40 ways out reaches a local stand-in for the internet._
2. **"Sites it may reach" against "reach nothing".** The prototype lists `github.com` with "Remove", but has no way to add a site. The line stays with its text "None. The app cannot reach the network." and there is no list. What an app needs from outside, a job brings in as data.
3. **"Install on this device"** in the prototype can only install Score itself, not one app. Left out (question 4).
4. **The prototype's word "network off · scripts on"** in the panel isn't true for previews: they run no scripts. The panel says "Preview. Scripts run once it is saved as an app."
5. **Pages often use `onclick=`.** Under the policy only whole marked scripts run. The agent is told to use `addEventListener`; "Save as app" names what won't work.
6. **A picture of an app** can't be taken without running it. The grid shows the page itself, scaled, without scripts.

## Open questions for the owner (default used if unanswered)
1. **An agent changes an app: does the new version replace the old one at once?** Recommended: no. It waits as "Version 4 is ready", you look at it and press "Use it". New **data** goes in without asking.
2. **What stops an app from spending too much?** Recommended: the prototype's daily number of tokens, 100,000, and beside it an amount of money if you set one. A model whose price isn't known can't be used while an amount is set.
3. **Other browsers:** the proof was only made in Chromium. Recommended: scripts run only in a browser in which the proof has passed; elsewhere the app is a still page with a sentence.
4. **"Install on this device"?** Recommended: leave it out until Score itself can be installed as an app from there.

## Rules (all RT.U3 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency. Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never `fc.configureGlobal`. Clocks are handed in; no test waits for real time.
**No network, no Docker, no real key:** no test and no coder runs `docker` or opens an outside connection; processes and sockets are handed in. Never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`, `codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push.
Don't edit the contract, `docs/API-CONTRACT.md`, `docs/ARCHITECTURE.md` or a file another task owns: stop and say what is missing. An invariant you find that no brief names goes into the report with its proof or a counterexample. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests, one suite at a time.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.
