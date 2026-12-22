# RT.R5-6 - The way in: port, routes, agent tools, pauses, removal

Read `RT.R5-0-overview.md` first, then `engines/registry.ts`, `engines/guard.ts` and the callers below. **Goal:** everything that makes or changes a task or a repeating job today reaches Score's stores, with as few changed lines as possible.
**Size 1.5 h. Review: full** (rights). Starts after 3 and 4. Paths are under `apps/server/src/`.

**The trick:** all callers hold an `EnginePort` and call `createTask`, `listRoutines` and so on. The composite port answers these members from Score first, and asks Hermes only about what is Hermes'. So the callers don't change.

## Part A: new file, `engines/own-work.ts`
```ts
export type OwnWork = Pick<HermesPort, 'listTasks' | 'getTask' | 'createTask' | 'patchTask' | 'taskAction'
  | 'listRoutines' | 'createRoutine' | 'patchRoutine' | 'deleteRoutine' | 'runRoutine' | 'moveRoutine' | 'pinFollowingRoutines'>
export function ownWork(deps: { db; ingest; guarded: HermesPort; engineOf; wake(): void }): OwnWork
```

| Call | Goes to |
|---|---|
| An id that starts with `st_` or `rj_` | Score |
| Any other id | Hermes, through the guard, as today |
| `createTask`, `createRoutine` | **always Score**; the agent's engine must have `tasks` or `schedules`, else 422 with today's sentence for coding agents (`noTasks`, moved here from the guard) |
| `listTasks(filter)`, `listRoutines(agentId)` | Both, joined. For an agent that isn't Hermes', only Score. Hermes can't be read: its part is missing and **said to be** (`unreadable`), Score's part is still answered |
| `moveRoutine` of a Hermes job | A new Score job for the target, turned **off**, with the prompt when `descriptionComplete`; the old one stays and is named in `leftBehind`. Its person turns one off and the other on. Nothing is deleted in Hermes |
| `pinFollowingRoutines` | Hermes' part as today; Score's jobs follow the agent's model anyway |

A prompt that Hermes' reader has cut or redacted (`descriptionComplete` false) is never copied: "Score can't read this job's whole text. Write it again here."

## Part B: edits
1. `engines/registry.ts`: `enginePort` gets `own?: OwnWork` in its parts; the composite's proxy answers `own`'s members before the guarded ones. The raw port stays reachable only for `engines/` and `hermes/`.
2. `engines/guard.ts`: `createTask` and `patchTask` keep refusing ids of other engines; the sentence moves. A comment: since R5 `createTask` and `createRoutine` of Hermes are called by nobody. Prove it by a static test (`scripts/`): no caller of the raw port's two members. They go with R7.
3. `http/tasks.ts`: the line that answers an empty list for agents that aren't Hermes' goes; `GET /:id` and `runIds` work through `readProjectedTask` as today. After a write, `wake()`.
4. `http/routines.ts`: the filter `engine === 'hermes'` becomes the capability `schedules`; ids aren't parsed there any more (`ownerOf…` for a Score job comes from the store). `http/repeating.ts`: `/api/agents/:id/assigned` says 502 only when an agent **has** a Hermes side that can't be read.
5. `http/plan-start.ts`: expected nothing: the step keys go into `origin_key`, so its promise "never twice" holds in the database now. `http/task-holds.ts`: "parks" through `port.taskAction` with `schedule` and `unblock`, as today; map them to `park` and `unpark` in 4's actions. Their sentences name Hermes in places: make them neutral.
6. `mcp/handlers/tasks.ts`: `tasks.list` and `tasks.comment` use the composite. New for both ways in: `tasks.create { title, body?, assignee?, dependsOn? }`, behind the agent's write switch (`mcp/access.ts`), at most 20 an hour per agent, `origin: 'agent'`, `created_by` the agent; the task stays `todo` with `wanted = 0` until a person starts it, unless the maker leads an open job in that chat (`wanted = 1`). An agent without the switch gets "not allowed".
7. `domain/profiles.ts` and Score's `lifecycle.ts`: removing an agent. Open tasks count in "assignments" already (they are projections). Score's jobs of that agent: listed in the preview and turned off with a reason in the removal's transaction; report the line for `lifecycle.ts` (R4-9 and this phase's join own it in turn).

## Tests
- `apps/server/test/engines/own-work.test.ts`. **Property:** random mixes of Score and Hermes ids, agents of three engines and all twelve calls: each call reaches exactly the right side, and the other side's data is unchanged. A profile with the same name as a Score agent is never asked.
- Static: no file outside `engines/` and `hermes/` gets the raw port; nobody calls Hermes' `createTask` or `createRoutine`.
- Hermes down, slow (its reads time out) and wrong: `/api/tasks`, `/api/routines`, `/assigned` answer Score's part within the usual time, and say what is missing.
- `/assign` in a chat, "Start plan", New task, the task sheet's edit, comment, archive; each with a Score, a Hermes and a Codex assignee.
- Pause and Resume of agent, brief and team over a mixed board (both kinds of task), with a crash in between; `recover`.
- `tasks.create`: without the switch, the 21st, for a Codex agent, for a removed one, with someone else's room, from a helper; a lead's own job starts it at once.
- Every existing test of these routes stays; where one expected a Hermes command for a **new** task, it now expects a Score row: list each such test with the reason in the report. That is a change of behaviour the owner decided, not a weakened test.

## Invariants
`R5-6a`: a call about a task or job reaches the side its id belongs to (PROPERTY-TESTED). `R5-6b`: nothing makes a new task or job in Hermes (PROVEN (static check)). `R5-6c`: Hermes being away hides only Hermes' part, and says so (PROPERTY-TESTED). `R5-6d`: agent tools can't start work outside their own lead (PROPERTY-TESTED).

## Bugs that could come back
"Nothing assigned" shown when the read had failed (the comment in `http/repeating.ts`); a call that reached a Hermes profile of the same name (adversarial review 7; `docs/bugs/v2.md` rows 32, 36); a lost receipt that made a second task (`fixed-bugs-1` #10, #41); a Score task's answer asking Hermes for its detail.

## Out of scope
Changing Hermes' own tasks or jobs, importing them (R7), the screens (8).

**Done when** the property over both sides holds and the static check passes.

**Rules:** the block at the end of `RT.R5-0-overview.md`, word for word.
