# RT.R5-7 - Join: wiring, start-up, fake mode, live check

Read `RT.R5-0-overview.md` first. **Written by the lead. Size 1.5 h. Review: full.** Starts after 2-6. Paths are under `apps/server/src/`.

## Part A: edits
1. **Start-up order** (`start-server*.ts`): database, engines and their recovery (R3-15), then `taskRunner.recover()`, then the pause holds' recovery, then the dispatcher, **last** the 30-second tick. A fire or task before recovery is done could double work that still counts as running.
   `start-server.ts` is close to 450 lines: the wiring goes into a new `start-server-work.ts`.
2. **Shutdown:** the tick stops first, then no `wake` starts anything; then as today.
3. **`wake`** is called from: 4's writes, the end of a run (where the dispatcher looks for more work today), Resume, the tick. One place each; a list with file and line goes into ARCHITECTURE.
4. `packages/contract/src/engines.ts`: `score: { tasks: true, schedules: true }`. Codex stays false for both.
5. `runtimes/score/tools/own-tools.ts`: `tasks.list`, `tasks.comment`, `tasks.create` with the rights of the agent's switches; `tasks.finish`, `tasks.block` only in a task's own run. Not for helpers. R3's note "no tasks tools" goes.
6. The rule of R4-5 "no memory writes in a job started from outside": now by `source.kind` being trigger or absent. If R4 isn't merged yet, the lead adds this at its join.
7. **History reset and the held installation:** `history-reset.ts` retires unfinished work. Add Score's: running tasks become `blocked` with "Score's work history was reset."; repeating jobs keep their schedule but get a new `next_run_at` from now. While all work is held (`frozen`), no fire and no task starts; missed times are noted once the hold ends.
8. `domain/room-delete.ts`: tasks of the room keep their row, lose `room_id`; waiting calls of any kind are dropped with the room. **Today nothing deletes a deleted room's rows in `room_queue`** (no foreign key, and this file doesn't name the table): add it, with a row in `docs/bugs/v2.md`. A row left behind would keep its task waiting for ever (5 skips a task with a row).
9. Fake mode: the seed gives Score agents two repeating jobs (one missed), four tasks (one waiting for another), and `[fake:task …]` scripts. **Fake mode's Hermes tasks and jobs stay** beside them until R7: the mixed lists are what the live system shows.
10. `docs/PLAN.md` ("Done when", once seen by the owner), `docs/SETUP.md` (nothing new to install), ARCHITECTURE: "Tasks and schedules".

## Tests
- `apps/server/test/score/r5-join.test.ts`. **Property:** a story with jobs and tasks over fake days, the server killed at a random moment and started again, up to three times: nothing is done twice, nothing is run late, every task and every fire has a true state. In a group chat with nobody there the second fire and the next task start by themselves; ordinary talk in a Direct chat ends no task.
- A start with 500 due times missed: one row per job that says how many, quick start, no turn.
- The machine's clock jumps back a day between two starts.
- With a Hermes port that throws on every call: tasks and jobs of Score agents work whole. That is the goal of R5.
- Extend: `stored-engines.property.test.ts`, `reused-ids.property.test.ts` (a new agent with an old id doesn't get the old one's jobs), the key search 13 #15 (prompts, bodies, notes, fires), the static route check.
- **e2e** in fake mode: `e2e/score-tasks.spec.ts` (new task, start, a card in it, done; a plan of three; Pause and Resume), `e2e/score-repeating.spec.ts` (new job, Run now, the work in its chat, off, moved to another agent). One run at 390px. Today's specs on tasks and repeating stay.
- The full check gates this task (decision 181).

## Live check, by the lead with the owner's OK
Own `SCORE_HOME`, vault and ports (decision 189), a cheap model, at most $1; results with times go to `docs/TASKLOG.md`.
1. A job every 5 minutes, twice, with the browser closed; then the server off over one time: missed, not made up for.
2. A plan of three tasks over two Score agents.
3. One new task for a Hermes test agent, done by a room turn: does the reply arrive and the task end? Its board must have **no** new card (read only, through Score's own list).
4. The same with that agent's gateway stopped: the task is `blocked` with a sentence.

## Invariants
`R5-7a`: with Hermes unreachable, tasks and repeating jobs of Score agents work (PROPERTY-TESTED). `R5-7b`: no unattended work starts before recovery is done (PROPERTY-TESTED, with the order in a test). `R5-7c`: while work is held, nothing starts by itself (PROPERTY-TESTED; extends decision 71's rule and `fixed-bugs-3` #96).

## Bugs that could come back
A freeze that didn't guard routine and task starts (`fixed-bugs-3` #96); a reset that left work alive (#95, #98); `job.upserted` missing after a change (`fixed-bugs-4` #84).

## Out of scope
The look (8), copying Hermes' tasks and jobs (R7).

**Done when** the "Done when" of the overview holds in fake mode and live.

**Rules:** the block at the end of `RT.R5-0-overview.md`, word for word; the live check is the lead's exception.
