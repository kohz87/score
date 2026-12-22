# RT.R5-0 - Overview: repeating jobs and tasks off Hermes

**Goal (PLAN RT.R5):** Score keeps tasks and repeating jobs in its own tables and does them with ordinary turns, whoever the agent is. Hermes' board and its scheduler get nothing new any more.
**Read first:** `docs/design/RT-runtime.md` 2.5, 3.3, 9, 12; AGENTS.md; CLAUDE.md; DECISIONS 162, 164, 182, 183, 189-198; API contract sections 7 and 22; `docs/briefs/TR-tasks.md`; `RT.R4-0-overview.md`.
**Words:** _repeating job_: a prompt with a schedule (`/api/routines`). _Recipe schedule_: a workflow with a schedule; Score runs those itself since decision 183 and they stay as they are. _Task_: a card on the Tasks page. _Board_: Hermes' own Kanban board.
**The idea that saves the code:** a task and a fire are both "put this text into that chat for that agent". Score has that already, for triggers. R5 makes it one shared function and adds two small stores in front of it.

## What the person sees when it is done
- The Tasks page and Workflows › Scheduled look and work the same for every agent on the Score runtime and on Hermes. New ones are Score's.
- A repeating job's work happens **in its chat**: the steps, the cards and the answer, not only a pasted result.
- Jobs run with the browser closed. One that was missed while Score was off is shown as missed and never run late by itself.
- A task has the run that did it, moves by itself while it is worked on, and waits in "Needs you" when a card is open.
- Old Hermes tasks and jobs stay in the lists with a small "Hermes" mark until R7, and can still be stopped, finished or deleted.

## Tasks
| Task | Owns | Who | Size | Review, and why | Starts after |
|---|---|---|---|---|---|
| 1 Foundation | Contract, migration | Lead | 1.5 h | full: migration | **now**, before R3-15 (R4 isn't needed) |
| 2 Starting work | One function that starts a job in a chat, and the queue | Agent | 1 h | full: used by triggers | 1; may start before R3-15 |
| 3 Repeating jobs | Store, due fires, runner | Agent | 2 h | full: starts paid work alone | 2 and **R3-15** |
| 4 Tasks store | Rows, states, order, projection | Agent | 2 h | full: stored data | 1; may start before R3-15 |
| 5 Tasks at work | A ready task becomes a turn and ends | Agent | 2 h | full: starts paid work alone | 2, 4 and **R3-15** |
| 6 The way in | Port, routes, agent tools, pauses, removal | Agent | 1.5 h | full: rights | 3, 4 |
| 7 Join | Wiring, start-up, fake mode, e2e, live check | Lead | 1.5 h | full: all of it | 2-6 |
| 8 Screens | Tasks and Scheduled as in the prototype | Agent | 1.5 h | light | 7 |

**Before R3-15:** 1, then 2 and 4 side by side: they use none of R3's unfinished code. **After it:** 3 and 5 side by side; 6 beside the end of 5.
**Critical path:** 1, 2, 3, 6, 7, 8: about 9 h. 1, 4, 5, 7, 8 is half an hour shorter, so 4 starts together with 2.
**Reviews, one per batch, by a fresh Opus 5.6 session after the fixes:** A = 1-3; B = 4-6; C = 7, 8.
R5 can run beside R4: they share only `packages/contract/src/engines.ts`, `engine.ts`' neighbours and `own-tools.ts`, which are the joins' files. The joins land one after the other.

## Who touches which existing file
A path appears once. `docs/CODEMAP.md`, the two ledgers and the counts in the static checks: **coders report the lines, the lead adds them.**

| File (under `apps/server/src/` unless it says more) | Task |
|---|---|
| `packages/contract/src/{repeating,routines,types,task-edits,triggers}.ts`, `docs/API-CONTRACT.md`, the migration | 1 |
| `domain/triggers/queue.ts`, `domain/triggers/{close-when-answered,report-back}.ts` | 2 |
| `domain/repeating-runner.ts`, `domain/routine-targets.ts` | 3 |
| `domain/tasks.ts`, `domain/ownership.ts` | 4 |
| `domain/approval-store.ts` (the task's ref only) | 5 |
| `engines/registry.ts`, `engines/guard.ts`, `http/{tasks,routines,repeating,task-holds,plan-start}.ts`, `mcp/handlers/tasks.ts`, `domain/profiles.ts` | 6 |
| `packages/contract/src/engines.ts`, `runtimes/score/tools/own-tools.ts`, `runtimes/score/fake-provider.ts`, `start-server*.ts`, `app-task-parking.ts`, `app-routes-work.ts`, `history-reset.ts`, `domain/room-delete.ts` | 7 |

Not touched: `domain/schedule-next.ts`, `domain/recipe-schedules.ts`, `domain/holds.ts`, `domain/brief-*.ts`, `http/{agent-pause,team-pause,agent-history}.ts`. They read `task_projections`, and Score's tasks are in it.
**Reused:** `parseSchedule`, `nextFire`, the 30-second tick, `GRACE_MS`, the queue "Next up", `createJob`, `storeMessage`, `reserveMessageRun`, `projectTask`, the pause holds, idempotency receipts, all of `bold/repeating/` and `BoldTasks*`.
**Deleted:** nothing on the Hermes side before R7. `routine_outputs_posted` gets no new rows for Score's jobs.

## Contradictions and gaps, and what these briefs do
1. **PLAN has no "Done when" for R5.** Proposed: _in fake mode and once live, with the Hermes gateway stopped, a job repeats twice in its chat, a missed one is shown and not run, a plan of three tasks is done in order by two agents, one waits for a card, Pause and Resume hold, and a restart in the middle starts nothing twice._
2. **The prototype says "Every job the team has"** on Tasks and draws four columns (To do, Doing, Needs you, Done); the contract has five (`in_review`). 8 draws four and shows `in_review` inside Needs you, because a person has to look at it.
3. **`hermesStatus` is a field of every task.** It stays as a plain word with the same values (`todo`, `ready`, `running`, `review`, `blocked`, `scheduled`, `done`, `archived`); R7 renames it.
4. **Hermes' poller deletes projections** it no longer finds on its board, where `incarnation` isn't null (`hermes/live/tasks.ts:236-270`). Score's rows have `incarnation` null and are safe; 4 tests that.
5. **Board lineage** (`history_id`) would make Score's tasks "inert" when kanban attempts are on. 4 makes the rule: a Score task belongs to no board and is always current.
6. **Hermes takes more schedule forms** than Score: `30m` once, a single date (`RoutineScheduleSchema`; `cron/jobs.py`). Score takes five-field cron and `every N m/h/d`. A one-time job is new in Score: question 2.
7. **A group chat runs one job at a time** (decision 164). A fire or task that finds its chat busy waits in "Next up", as a trigger does. A finished job stays `waiting_on_you`, which counts as running (`domain/exchanges/job-store.ts`, `activeJob`), and only a trigger can close its job by itself today: so 2 gives the jobs of schedules and tasks an end of their own.
8. **Codex** has neither tasks nor schedules (design 2.5). That stays; room work and workflow steps are open to it.
9. **Capability `tasks` and `schedules` of Hermes agents stay on:** Score does their new tasks with room turns. So R7 has less to move.

## Open questions for the owner (default used if unanswered)
1. **Who marks a task done?** Recommended: the agent says "finished" and the task waits in Needs you until a person presses Done. A task made by a plan with later steps goes on at once, because the next step depends on it.
2. **One-time jobs ("Monday at 09:00, once")?** Recommended: yes, small: `at` with a date; the prototype's chat offers it.
3. **Decided by the lead: no default spend cap** for repeating jobs or tasks. A cap exists only when a person sets one (decision 197); under a cap, a call of unknown price would pause the job. The triggers' own cap stays as it is.
4. **A chat for a job without one:** recommended the agent's Direct chat.

## Rules (all RT.R5 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency. Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never `fc.configureGlobal`. Clocks are handed in; no test waits for real time.
**No network, no Docker, no real key:** no test and no coder runs `docker` or opens an outside connection; processes and sockets are handed in. Never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`, `codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push.
Don't edit the contract, `docs/API-CONTRACT.md`, `docs/ARCHITECTURE.md` or a file another task owns: stop and say what is missing. An invariant you find that no brief names goes into the report with its proof or a counterexample. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests, one suite at a time.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.
