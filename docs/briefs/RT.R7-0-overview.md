# RT.R7-0 - Overview: agents copied from Hermes, then Hermes removed

**Goal (PLAN RT.R7):** each Hermes agent goes on as a Score (or Codex) agent with its name, chats, rooms, instructions, notes, skills and jobs; then Score has no Hermes code left. Hermes itself stays installed and complete on the computer.
**Read first:** `docs/design/RT-runtime.md` 2.3, 5.3, 9, 11.4; AGENTS.md; CLAUDE.md; DECISIONS 171, 188-198; `RT.R3-13-engine-change.md`; `RT.R4-0-overview.md`, `RT.R5-0-overview.md`.
**Words:** _copy_: an agent's texts and jobs are read from Hermes and written into Score. _Way back_: undoing it. _The waiting time_: the days between the last agent moved and the first line removed.
**The one rule:** the product **never writes to Hermes** for this. What has to change there (pausing jobs, stopping a gateway) the person does with a command that Score shows. So nothing of R7 can damage an agent in Hermes. **"Remove agent" isn't used on a Hermes agent:** it runs `hermes profile delete`. An agent that doesn't move gets "Leave in Hermes" (4), which writes only in Score.

## What the person sees when it is done
- On a Hermes agent's page: "Move to Score". A preview shows each text, note, skill, job and task, what is left behind and why, and what to do in Hermes first.
- One "Move" later the same agent answers in the same chats. "Back to Hermes" stays there until the end of the waiting time.
- After that: no Hermes in Settings, no Hermes updates, no plugin. Old chats, runs, costs and approvals are as they were; an old run still says "Hermes".

## Tasks
| Task | Owns | Who | Size | Review, and why | Starts after |
|---|---|---|---|---|---|
| 1 Foundation | Migration, contract, types | Lead | 1.5 h | full: stored data | R6, **RT.M** |
| 2 Reader | Reads Hermes for the copy, and can't write | Agent | 1.5 h | full: secrets | 1 |
| 3 Preview | What would be copied, dropped, blocked | Agent | 1.5 h | full: it decides what is lost | 1 |
| 4 Move and back | One transaction each way; "Leave in Hermes" | Agent | 2 h | full: rights, stored data | 3 |
| 5 Jobs and tasks | Copies of both, turned off | Agent | 1.5 h | full: could run twice | 1 |
| 6 Move dialog | The screens | Agent | 1.5 h | light | 3 |
| 7 Join and rehearsal | Wiring, the copy of Hermes, the runbook | Lead | 2 h | full: all of it | 2-6 |
| **The owner moves the agents** (runbook in 7), then the **waiting time** | | Owner, lead | | | 7 |
| 8 Fake mode without Hermes | The made-up team on Score's engine | Agent | 2 h | full: every test rests on it | 1 |
| 9 Tests off the fake port | 88 server test files | Agent | 2 h | light: a mechanical change | 8 |
| 10 Web without Hermes | Screens and e2e | Agent | 2 h | light: removal | 7, 8, **gate** |
| 11 Routes and engine | Server callers, contract | Agent | 2 h | full: removal | 9, 10 |
| 12 Adapter and plugin | `hermes/`, `hermes-plugin/`, their tests | Agent | 1.5 h | full: rules must not go with it | 11 |
| 13 The end | Checks, docs, release, the step in `~/.hermes` | Lead | 1.5 h | full: the phase review | 12 |

**Side by side:** 2, 3, 5 after 1, and 8 beside all of them; then 4 and 6.
**Critical path:** 1, 3, 4, 7 (about 7 h), the owner's moves and the waiting time, then 10, 11, 12, 13 (about 7 h).
**Reviews, one per batch, by a fresh Opus 5.6 session after the fixes:** A = 1-7; B = 8, 9; C = 10-13 with the phase gate and Gemini's whole-repo review.

**The gate before 10, all four, ticked by the owner in TASKLOG:** (1) every Hermes agent has moved or was left in Hermes (4), none was removed for it; (2) the waiting time is over without "Back to Hermes"; (3) the owner no longer needs 3.x (11.4: its way back ends here); (4) a backup of Score's home exists and a restore of it was tried.

## Three ways back
| Until | What | How |
|---|---|---|
| The gate | One agent | "Back to Hermes" (4), then the runbook's commands to turn its jobs and gateway on again. Turns made on Score are unknown to Hermes |
| Deletion of the backup | All of Score | The tag `v2-last-with-hermes`, that build, and the backup of the home. Work since then is lost |
| Always | Hermes itself | Never changed but by the owner's own commands; each has its opposite in the runbook |

## Who touches which existing file
`docs/CODEMAP.md`, the ledgers and the static counts: reported by coders, added by the lead. For 10-12 the briefs name folders: they run one after the other.

| File (under `apps/server/src/` unless it says more) | Task |
|---|---|
| the migration, `packages/contract/src/{engine-change,agent-profiles}.ts`, `docs/API-CONTRACT.md`, `engines/engine-of.ts` | 1 |
| `domain/engine-change/{preview,apply}.ts`, `domain/agent-lifecycle.ts`, `domain/score-agents/lifecycle.ts`, `engines/registry.ts` (the list) | 4 |
| `http/agent-engine.ts`, `app-bridge.ts` and `start-server*.ts` (wiring of the copy) | 7 |
| `hermes/fake/*`, `start-server.ts` and `start-server-state.ts` (fake mode) | 8, after 7 for the last two |

**Reused:** the engine change of R3-13 whole, `addNote`, `parseSkill`, the stores of R5, `profileHome` and the safe file readers of `hermes/live/`, `redactKeys`. **Deleted by 10-12:** `hermes/` (25,600 lines), `hermes-plugin/` (9,000), `test/hermes/` (21,600) and their callers, less what moved out in R6-2, R6-7 and 8.

## Contradictions and gaps, and what these briefs do
1. **PLAN has no "Done when" for R7.** Proposed: _every agent the owner kept answers on Score or Codex with its old chats; a search for Hermes in the code finds only old records, the engine name in the list of stored runtimes, and the folder that agents may not open; and the owner's Hermes still works by itself._
2. **Telegram, Discord and the like end.** Hermes' gateway is how an agent is reached there, and messaging adapters are a non-goal of v2 (design 1). An agent moved to Score can't be reached there any more (question 1).
3. **Sessions started outside Score** (terminal, Telegram) can't be read after the end. Those the person wants must be imported as chats before the gate, with the button that exists. The preview counts them.
4. **`listMemory` cuts at 2,000 characters and hides more than keys.** A copy needs the real text. Task 2 reads whole and removes only keys (`redactKeys`).
5. **Skills in Score have one name for everybody** (R4-1). Two agents with different skills of one name: the second gets `name-2`, shown in the preview.
6. **What a Hermes job has and Score's hasn't:** a script, `no_agent`, output of another job as input, its own tool sets, delivery to a messaging channel. Listed as "not copied"; a job that is only a script isn't copied at all.
7. **13 #17** (nobody can read a key) stays open for Codex (decision 198), and for any program the person runs, a Hermes started by hand included. The key screen stops naming Hermes agents, not the fact.
8. **`~/.hermes` stays forbidden** as a workspace after the code is gone: the folder and its sign-ins are still there. This one rule outlives the adapter (11).
9. **Tables of Hermes work** (`kanban_*`, `command_intents`, `ingest_*`, …) aren't dropped here. RT.E2 does it when the owner says so; until then they are history, and the second way back needs nothing from them.
10. **`RuntimeSchema` keeps `hermes`** ("the list only grows"); `EngineSchema` loses it.

## Open questions for the owner (default used if unanswered)
1. **Do you use an agent over Telegram or another messenger?** Recommended: if yes, "Leave in Hermes": the profile goes on there by itself, outside Score. If no, nothing is lost.
2. **How long to wait after the last move?** Recommended: 14 days, with every kind of work done at least once.
3. **Which agents move, to what, and which are left in Hermes?** Recommended: decide on the list in the runbook; a model with ChatGPT sign-in becomes Codex, which can't lead (198); all others need an API key.
4. **Copy notes and skills?** Recommended: notes yes, one tick each; only the skills the person ticks.
5. **After the end, take Score's plugin out of Hermes?** Recommended: disable it (one command per profile), and delete no profile. Uninstalling Hermes isn't part of R7.

## Rules (all RT.R7 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency. Never weaken, skip or delete a test of a fixed bug, unless the code it guards goes too: then it is listed with its proof. A new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never `fc.configureGlobal`.
**No network, no Docker, no real key, no real Hermes:** no test and no coder runs `hermes`, `docker`, `codex`, `claude` or `scripts/score`, opens an outside connection, or reads anything under `~/.hermes`, `~/.score` or `~/.codex`; test data is made up in a temporary folder. Leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push. **Anything that touches the owner's `~/.hermes` is done with the owner present, one command at a time, from the runbook.**
Don't edit the contract, `docs/API-CONTRACT.md`, `docs/ARCHITECTURE.md` or a file another task owns: stop and say what is missing. An invariant you find that no brief names goes into the report with its proof or a counterexample. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests, one suite at a time.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.
