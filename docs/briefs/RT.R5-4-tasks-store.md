# RT.R5-4 - Tasks: Score's own rows, states and order

Read `RT.R5-0-overview.md` first, then `domain/tasks.ts`, `hermes/live/task-model.ts` (the column mapping) and `domain/holds.ts`. **Goal:** a task can be made, changed, ordered and moved through its states without Hermes, and every reader of today sees it.
**Size 2 h. Review: full** (stored data). Starts after 1, also before R3-15. Beside 2. Paths are under `apps/server/src/`.

**The main point:** `task_projections` holds the picture of a task that briefs, pauses, plans, the agent's history, the journey, approvals and the web read. Score's tasks are written there too, in the **same transaction** as their own row. So none of those readers changes.

## Part A: new files in `domain/score-tasks/`

**1. `states.ts`**, pure:
```ts
export type TaskState = 'todo' | 'ready' | 'scheduled' | 'running' | 'review' | 'blocked' | 'done' | 'archived'
export type TaskMove = 'start' | 'begin' | 'finish' | 'fail' | 'block' | 'unblock' | 'request_review' | 'request_changes' | 'complete' | 'archive' | 'park' | 'unpark' | 'depend' | 'free'
export function nextState(from: TaskState, move: TaskMove, facts: { open: boolean /* a task it depends on isn't done */; wanted: boolean /* somebody started it */ }): TaskState | null // null: refused
export function columnOf(state: TaskState): TaskColumn; export function badgeOf(…): TaskSummary['badge']
```
- One table over all states and moves; the compiler asks for every pair (`Record<TaskState, Record<TaskMove, …>>`).
- `todo`: waits for others or hasn't been started. `ready`: may start as soon as its agent and chat are free. `scheduled`: parked by a pause, as today's holds expect. `unpark` and `free` give `ready` only when it is `wanted` **and** nothing is open, else `todo`: a pause also parks tasks that nobody has started (`domain/holds.ts`, `PARKABLE`), and Resume must not start them.
- `start` and `unblock` set `wanted`; a skipped call takes it away (task 2). A task that is started while others are open stays `todo` with `wanted = 1`, and `free` lets it go.
- `running` → `finish` → `review` (question 1), or `done` when the task was made by a plan and another one depends on it. `fail` → `blocked` with a note.
- `block` while running is refused: "Stop the run first."
- Columns: todo, ready and scheduled are `planned`; running `working`; review `in_review`; blocked `needs_you`; done `done`. Archived tasks aren't listed.

**2. `store.ts`**, the only SQL on the three tables: `createTask`, `patchTask`, `moveTask`, `readyTasks`, `freeDependants`, `getTask`, `listTasks(filter)`.
- **Every write ends with `project(sqlite, id)`**: row to `TaskDetail`, `projectTask(sqlite, detail, revision, null)`, and one `task.upserted`. `incarnation` null on purpose: Hermes' poller removes only rows with one (`hermes/live/tasks.ts:236-270`). The revision is the row's own column, one up with each write.
- `origin_key`: the idempotency key; the same key again gives the task that exists, and another body with the same key 409.
- Dependencies: at most 20; all must be Score's tasks that aren't archived; **no circle**, checked by walking up in the same transaction; "These tasks would wait for each other." A task that is done frees its dependants (`free`): `todo` becomes `ready` when it is `wanted` and nothing is open any more. A task that is **archived** is never done, so its dependants would wait for ever: the link goes, and a dependant that is `wanted` becomes `blocked`, "T-3 was archived."; the person unblocks it.
- `n` is the next number, in the transaction. Key `T-<n>`.
- Texts: title and body are what the person wrote, `redact` as for chat text before storing (`plan-start.ts` does it today); activity lines at most 2,000 characters; at most 200 activity lines are shown, all are kept.
- `steps`: `domain/steps.ts` reads a checklist from the body. Reused.

**3. `actions.ts`**: `taskAction(sqlite, { taskId, action, text?, author? })`: the actions of `TaskActionRequest` onto moves, with today's answers `{ taskId, action, hermesStatus }` and 409 for a move that isn't possible, in words: "This task is already done." `comment` writes activity only.

## Part B: edits
1. `domain/ownership.ts`: a Score task belongs to no board: `isScoreTask(id)` (`st_`), `stampHistoryId` isn't written for it, `ownershipOf` and `currentOnly` treat its rows as current. `currentOnly` gives a piece of SQL by column: check each of its callers (list them in the report) and choose the smallest change, likely `OR task_id LIKE 'st\_%'`. **With attempts off nothing changes.**
2. `domain/tasks.ts`: `matchesTask` and friends only if they assume a Hermes id somewhere; expected: nothing.

## Tests (`apps/server/test/domain/score-tasks/*.test.ts`)
- **Exhaustive:** `nextState` over all states, moves and facts, against a table written by hand in the test; every state but archived can reach `done`; nothing leaves `archived`.
- **Property:** random creates, links, moves, patches and pauses: the projection always equals the row; no `running` without an agent; no circle; a task is `ready` only when it is `wanted` and nothing it depends on is open, and a `wanted` one with nothing open and no hold never stays `todo`; Resume starts nothing that nobody started; `n` has no double.
- **Property, with Hermes beside it:** random Score writes while Hermes' poller runs with random boards (its fixtures): no Score row is changed, stamped or deleted, and no Hermes row by Score.
- **Property:** pauses of brief, agent and team at once, through `domain/holds.ts` and `createTaskHolds` with this store: a task is parked while any hold is left and released with the last one.
- Attempts on (`SCORE_KANBAN_ATTEMPTS=1`) and off: a Score task's brief link, pause and room link are never inert.
- Twenty creates at once with one key; a create with a key used by another body.
- Hostile titles and bodies: 500 characters, only spaces (refused), a checklist of 1,000 lines.
- Report: `listTasks` with 5,000 tasks; the size of the largest projection.

## Invariants
`R5-4a`: a task's projection equals its row after every commit (PROPERTY-TESTED). `R5-4b`: the state table is total and has no way back out of `archived` (PROVEN (exhaustive)). `R5-4c`: tasks never wait for each other in a circle (PROPERTY-TESTED). `R5-4d`: Hermes' poller never touches a Score task (PROPERTY-TESTED). `R5-4e`: a pause releases exactly what it parked (PROPERTY-TESTED; extends the holds' rules).

## Bugs that could come back
Pause sending tasks to the wrong state (`fixed-bugs-1` #20), one Resume releasing another's hold (#22), a started task parked (#24); duplicate tasks from two plan starts (#41); lost edges of late links (#43); holds of rows without a matching board (`fixed-bugs-2` #25); a task shown twice in Needs you (`docs/bugs/v2.md` row 58).

## Out of scope
Doing a task (5), routes (6), a reviewer agent, due dates (the prototype draws one; report it), hard delete.

**Done when** the poller property and the exhaustive table hold.

**Rules:** the block at the end of `RT.R5-0-overview.md`, word for word.
