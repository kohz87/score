# RT.R6-0 - Overview: a browser on a desktop that Score runs

**Goal (PLAN RT.R6):** a Score agent works in a real browser on a desktop of its own; the person watches it live, takes over and gives it back; and none of it can reach this computer, its network or Score's keys.
**Read first:** `docs/design/RT-runtime.md` 2.5, 5.3, 5.4, 7; AGENTS.md; CLAUDE.md; DECISIONS 135, 158, 189-198; `docs/briefs/3.17.0-take-over.md`; `RT.R2-11-confinement.md`; `RT.R3-0-overview.md`, `RT.R3-6-web.md`, `RT.R3-14-local-shell.md`.
**Words:** a _desk_ is one confined box with a virtual screen and one browser in it. _Take-over_: a person drives and the agent waits.
**One picture of it:** one bwrap box per desk **without any network**. Inside: Xvnc (the screen), Chrome, and a small helper script. Three sockets as files lead out: the screen (for the viewer Score has already), the browser's control line, and Score's own web proxy, which is the only way to the internet.

## What the person sees when it is done
- An agent's page has a switch "Screen and browser", off at first.
- When the agent uses it, its card on **Screens** is live: the page it is on, its steps beside it, "Take over" and "Give back control" as today.
- The first time an agent opens a site there is a card; the first click or typing on a site has one too, with "for this job".
- A password box is never typed into by an agent: it asks the person to take over.
- "Shared browser": one browser with the person's own sign-ins, used by one agent at a time, "You drive" at any moment. It asks for each site by itself: an allowed `web_fetch` or approvals set to `off` never open it.
- The desktops of Hermes agents still show, exactly as before, until R7.

## Tasks
| Task | Owns | Who | Size | Review, and why | Starts after |
|---|---|---|---|---|---|
| 1 Rehearsal and foundation | Does the box work here? Then types, contract, migration | Lead | 2 h | full: migration, confinement | R3-15; R3-14 part A |
| 2 Viewer moved | The screen viewer out of `hermes/` | Agent | 1 h | light: a pure move | 1 |
| 3 The desk | Box, helper script, limits, clean-up, probe | Agent | 2 h | full: starts processes | 1 |
| 4 The web proxy | The only way out of a desk | Agent | 1.5 h | full: network | 1, R3-6 |
| 5 Browser client | Pages, elements, clicks over the control line | Agent | 2 h | full: hostile input | 1 |
| 6 Browser tools and gate | Tools, cards, grants, pictures for the model | Agent | 2 h | full: approvals | 4, 5 |
| 7 Take-over and the shared browser | Score's own lease | Agent | 1.5 h | full: input, sign-ins | 2, 3 |
| 8 Join | Wiring, fake mode, e2e, live checks | Lead | 2 h | full: all of it | 2-7 |
| 9 Screens | Switch, steps, shared browser | Agent | 1.5 h | full: protected surface | 8 |

**Side by side:** after 1: 2, 3, 4 and 5. Then 6 and 7.
**Critical path:** 1, 5, 6, 8, 9: about 9.5 h.
**Reviews, one per batch, by a fresh Opus 5.6 session after the fixes:** A = 1-5; B = 6, 7; C = 8, 9.
**Task 1 can end R6 here.** If Chrome doesn't run in the box on this computer, the lead stops and tells the owner, with what was measured. Nothing else is started before.

## Who touches which existing file
A path appears once. `docs/CODEMAP.md`, the two ledgers and the counts in the static checks: **coders report the lines, the lead adds them.**

| File (under `apps/server/src/` unless it says more) | Task |
|---|---|
| `packages/contract/src/{watch,agent-profiles,sandbox}.ts`, `docs/API-CONTRACT.md`, the migration, `runtimes/score/tools/types.ts`, `runtimes/score/types.ts` | 1 |
| `hermes/live/bot-screen*.ts`, `hermes/live/live-port-lifecycle.ts` | 2 |
| `runtimes/confine/args.ts` | 3 |
| `runtimes/score/tools/{check-call,gate-rules,card}.ts`, `runtimes/score/{gate-facts,tool-specs}.ts`, `runtimes/score/providers/*` (a picture in a result) | 6 |
| `hermes/live/bot-takeover.ts`, `http/{watch,bot-takeover}.ts`, `engines/registry.ts` | 7 |
| `packages/contract/src/engines.ts`, `start-server*.ts`, `app-routes-system.ts`, `domain/score-agents/store.ts`, `domain/key-readers.ts`, `docs/SETUP.md` | 8 |

**Reused:** `confinedCommand` and its probe (R2-11), the process starter, clean-up and limits of the local shell (R3-14), `net/address.ts` and `pinnedRequest`'s checks (R3-6), the RFB client, PNG writer and take-over logic, the media store, the watch frames, all of `bold/take-over/`.
**Deleted:** nothing before R7. Then `bot-screen-lease.ts` and the plugin's desktop commands go.

## Contradictions and gaps, and what these briefs do
1. **PLAN has no "Done when" for R6.** Proposed: _in fake mode and once live, a Score agent opens a page after a card, reads it, fills a form after a second card, the person takes over, signs in and gives back, and from inside the desk nothing on this computer or its network can be reached._
2. **A desktop with a terminal is a way around the gate:** typing into it would be a command nobody asked about. So the desk has **no terminal, no file manager, no menu**, only the browser. The prototype draws a terminal on `builder`'s screen: commands stay in the step list, where they are today (question 1).
3. **A browser that could reach `127.0.0.1`** would reach Score itself, on a port the person trusts. That is why the box has no network at all, and it also closes the gap R2-11g (sockets without a file) for desks.
4. **`playwright-core` isn't used** (Apache-2.0, allowed): it wants a port or a pipe to a browser it started itself, and the browser is in a box behind a file socket **(unverified)**. The control line is plain JSON; what Score needs of it is small.
5. **Programs, not dependencies:** Xvnc (TigerVNC, GPL) and Google Chrome (not open source) are installed on this computer and are only started, as Docker is. Nothing of them is shipped. The owner should know this (question 4).
6. **`BotScreenStatus.sandboxed`** meant "in Hermes' terminal sandbox". It stays for Hermes and isn't used for Score's.
7. **The contract's words "bot-screen" and "Hermes' lease"** stay in the paths; the text becomes neutral.
8. **"This computer"** in the prototype (agents use the person's own desktop through cua-driver) isn't in R6 (question 2).
9. **Downloads and uploads** in the browser are off in R6. An agent reads files through `web_fetch` or its workspace.
10. **Memory:** Hermes' own notes say about 1 GB for a desk with one page (`tools/bot_desktop/`). Limits: 3 desks at once, each at most 3 GB, off after 15 minutes without use.

## Open questions for the owner (default used if unanswered)
1. **Only a browser on the desk?** Recommended: yes. Other programs can be added later one by one, each with its own rule.
2. **"This computer" (your own desktop)?** Recommended: not in R6, and only with a design of its own: there every wall of this plan is missing.
3. **Does every click ask?** Recommended: once per site and job, after the first "for this job". Score can't tell a harmless click from "Buy", and says so on the card.
4. **Are Google Chrome and TigerVNC fine as programs the person installs?** Recommended: yes; Chromium works as well when it is there.
5. **May the box run Chrome without Chrome's own sandbox,** if task 1 shows that both together don't work? Recommended: yes for agents' desks, because the box has no home folder and no network; for the shared browser with your sign-ins only after you have seen the result.

## Steps that are not tasks
The rehearsal of 1 and the live checks of 8 start Xvnc and Chrome on this computer, by the lead, with the owner's OK, and `node scripts/capacity.mjs` first (rule 3).

## Rules (all RT.R6 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency. Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never `fc.configureGlobal`.
**No network, no Docker, no browser, no real key:** no test and no coder runs `docker`, `Xvnc` or `google-chrome` or opens an outside connection; processes and sockets are handed in. Never read `~/.score`, `~/.hermes`, `~/.codex`, any browser's profile, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`, `codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push. Code taken over from Hermes (MIT) is named in `THIRD_PARTY_NOTICES.md` and in a line at its top; only the lead reads `~/.hermes/hermes-agent`.
Don't edit the contract, `docs/API-CONTRACT.md`, `docs/ARCHITECTURE.md` or a file another task owns: stop and say what is missing. An invariant you find that no brief names goes into the report with its proof or a counterexample. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests, one suite at a time.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.
