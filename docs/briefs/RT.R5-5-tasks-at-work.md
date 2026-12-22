# RT.R5-5 - Tasks at work: from ready to finished

Read `RT.R5-0-overview.md` first, then `domain/exchanges/` (how a job ends) and `RT.R3-10-own-tools.md`. **Goal:** a ready task starts one turn in its chat, follows that work, and ends in a state that is true, also after Stop, an error or a restart.
**Size 2 h. Review: full** (it starts paid work with nobody there). Starts after 2 and 4. Paths are under `apps/server/src/`.

## Part A: new files in `domain/score-tasks/`

**1. `runner.ts`**
```ts
export function startReady(sqlite, now, facts: { mayStart(agentId: string): string | null }): { drafts: DomainEventDraft[]; started: string[] }
export function taskRunner(deps): { wake(): Promise<void>; recover(): Promise<void> }
```
- `wake` runs after a task became ready, after a job ended, after a pause ended, and on the 30-second tick as a net under it. No timer of its own.
- Oldest ready task first; **one running task per agent**, so a plan with ten tasks for one agent is done one after another. Different agents work side by side.
- `mayStart`: the agent is there, its engine has `tasks`, isn't paused, the installation isn't held. A reason that will pass (paused, busy): the task stays `ready`. A reason that won't (removed, no engine, no key): `blocked` with the sentence.
- Start, in one transaction: `begin`, `tries + 1`, `takeCall` of task 2 with `callId = "<tries>"`, `job_id` set. A busy group chat puts the call in "Next up": the task stays `ready`, shown as "Waits for this chat", and isn't sent twice (the queue's key).
- `WorkKind` for `task`: still wanted = the task is `ready` and has this try.

**2. `opening.ts`**, pure: the text the agent gets: title, body, what the tasks before it left (their final notes, at most 4,000 characters each, quoted as other people's words), then "This is task T-12. When it is done, call task_finish with a short result. If you can't go on, call task_block and say what you need." For engines without Score's tools in their turn (Hermes without MCP access): "Answer with the result." instead, see below.

**3. `ending.ts`**: `settleTask(sqlite, jobId, now)`, called when the job's last turn has ended and nothing in the job waits:

| What happened | The task |
|---|---|
| `task_finish` was called | `finish`, its text is the note |
| `task_block` was called | `blocked`, its text is the note |
| The turn completed without either | `finish`, the first 500 characters of the reply are the note |
| The turn failed, or the spend cap stopped it | `blocked`, with the run's own sentence |
| Stopped by the person | `blocked`, "You stopped this." |
| Interrupted by a restart | `blocked`, "Score restarted while this was running." It is **never** started again by itself |
| A hand-off is still open in the job | nothing yet: the task runs until the job is quiet |

`blocked` → `unblock` by the person makes it `ready` again, a new try, a new job.
Where "the job is quiet" is known: the place that today closes a trigger's job when it was answered (`triggers/close-when-answered.ts`, `closeIfAnswered`) has the same question. Use its function for "nothing runs or waits here"; report the line if it must be exported.

**4. `tools.ts`**: two `OwnTool`s for the engine and for MCP: `tasks.finish { result }`, `tasks.block { reason }`. They work only in a run whose job belongs to a running task of this agent; the task comes from the run, there is no id argument. They **note** the answer; the state changes when the job is quiet, so a tool call in the middle can't end a task whose agent goes on working. The last call counts.

## Part B: one edit
`domain/approval-store.ts`: `approvalView` adds the ref `{ kind: 'task', taskId }` when the approval's run belongs to a job of a Score task. That is all the board needs: `withApproval` (`domain/tasks.ts`) then shows the task in Needs you with the card, and takes it back when it is answered. The file has no room to spare: at most 12 lines, else a helper in `score-tasks/`.

## Tests (`apps/server/test/score/tasks-at-work*.test.ts`)
With the real dispatcher, the Score engine with `FakeProvider`, and a fake Hermes port.
- **Property, the big one:** random boards with links, 3 agents, random endings of turns, Stops, pauses, cards, busy chats, and crashes at every await, then recovery: a task is never worked on twice at once; no try is started twice; an agent has at most one running task; a dependant starts only after all it waits for are done; at rest, no task is `running` without a live turn; nothing that may start stays ready for ever.
- **Property:** the same board with Score and with Hermes agents ends in the same states.
- Restart in each state. Two starts of the server's recovery.
- A person moves a card by hand while it is worked on: `complete` while running asks for Stop first (409 with the sentence).
- The assignee is changed while ready (goes on with the new one), while running (409).
- A task tool from a run without a task, from another agent's task, from a helper (R4-7): unknown tool or "This isn't your task."
- A card in a task: the task is in Needs you once, not twice.
- The chat is deleted, archived or rewound while its task waits or runs.
- Report: time from "ready" to the reserved turn.

## Invariants
`R5-5a`: a try of a task starts at most one job (PROPERTY-TESTED). `R5-5b`: `running` means there is live or waiting work (PROPERTY-TESTED). `R5-5c`: a dependant never starts early (PROPERTY-TESTED). `R5-5d`: no task is started again by itself after a restart or a Stop (PROPERTY-TESTED). `R5-5e`: an agent ends only its own task (PROPERTY-TESTED).

## Bugs that could come back
Two starts of one plan (`fixed-bugs-1` #41); tasks parked after they started (#24); a finished result lost at a restart (`fixed-bugs-3` #44); a run that ended with an open question shown nowhere (`docs/bugs/v2.md` rows 48, 49); a task shown twice (row 58).

## Out of scope
Several agents on one task (that is a job with hand-offs or a workflow), a reviewer agent, trying again by itself.

**Done when** the big property holds with crashes at every await.

**Rules:** the block at the end of `RT.R5-0-overview.md`, word for word.
