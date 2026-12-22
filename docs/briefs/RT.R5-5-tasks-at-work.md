# RT.R5-5 - Tasks at work: from ready to finished

Read `RT.R5-0-overview.md` first, then `domain/exchanges/` (how a job ends) and `RT.R3-10-own-tools.md`. **Goal:** a ready task starts one turn in its chat, follows that work, and ends in a state that is true, also after Stop, an error or a restart.
**Size 2 h. Review: full** (it starts paid work with nobody there). Starts after 2, 4 **and R3-15**. Beside 3. Paths are under `apps/server/src/`.

## Part A: new files in `domain/score-tasks/`

**1. `runner.ts`**
```ts
export function startReady(sqlite, now, facts: { mayStart(agentId: string): string | null }): { drafts: DomainEventDraft[]; started: string[] }
export function taskRunner(deps): { wake(): Promise<void>; recover(): Promise<void> }
```
- `wake` runs after a task became ready, after a job ended, after a pause ended, and on the 30-second tick as a net under it. No timer of its own.
- Each task has a transaction of its own, and one that goes wrong holds up no other. Of each agent only the oldest ready task for a chat asks for it.
- Oldest ready task first; **one running task per agent**, so a plan with ten tasks for one agent is done one after another. Different agents work side by side.
- `mayStart`: the agent is there, its engine has `tasks`, isn't paused, the installation isn't held. A reason that will pass (paused, busy): the task stays `ready`. A reason that won't (removed, no engine, no key): `blocked` with the sentence.
- **A task with a row in `room_queue` is skipped.** Else `takeCall` of task 2 with `callId = "<tries + 1>"`. A busy group chat puts the call in "Next up": the task stays `ready` with its old `tries`, shown as "Waits for this chat". `tries` goes up only when the job really starts, at once or from the queue. Counting each attempt would give every wake a new key and a second row; not counting it would hit the queue's UNIQUE key, and its plain `INSERT` throws.
- `WorkKind` for `task`. Still wanted: `ready`, `tries + 1` is this call, and the agent has no running task; a call dropped for the last reason is queued again by a later wake. Record the start: `begin`, `tries + 1`, `job_id`, `message_id`, `answer` emptied, in the transaction that starts the job.
- **What belongs to the task:** in a group chat its job. In a Direct chat its opening message, its `run_id` and the turns that follow from them (`chain_id`), never `job_id`: that is the chat's default job, with all ordinary talk in it. `run_id` is stored when the turn starts.

**2. `opening.ts`**, pure: the text the agent gets: title, body, what the tasks before it left (their final notes, at most 4,000 characters each, quoted as other people's words), then "This is task T-12. When it is done, call tasks_finish with a short result. If you can't go on, call tasks_block and say what you need." (The tools are `tasks.finish` and `tasks.block`; the model sees them with `_`, `tools/names.ts`. Take the words from `modelName`, don't write them twice.) For engines without Score's tools in their turn (Hermes without MCP access): "Answer with the result." instead, see below.

**3. `ending.ts`**: `settleTask(sqlite, taskId, now)`, called when the last turn that belongs to the task has ended and nothing of it waits:

| What happened | The task |
|---|---|
| `tasks.finish` was called | `finish`, its text is the note |
| `tasks.block` was called | `blocked`, its text is the note |
| The turn completed without either, and the agent was told to use them | `review`, also in a plan: a person looks before the next step starts. The first 500 characters of the reply are the note |
| The turn completed, and the agent has no such tools | `finish`, the note as above |
| The turn failed, or the spend cap stopped it | `blocked`, with the run's own sentence |
| Stopped by the person | `blocked`, "You stopped this." |
| Interrupted by a restart | `blocked`, "Score restarted while this was running." It is **never** started again by itself |
| A hand-off of the task is still open | nothing yet: the task runs until its work is quiet |

After the state is stored, in the same transaction: `closeWork` (task 2) for a group chat, whatever the ending was, so that the next task of a plan can start there.
`blocked` → `unblock` by the person makes it `ready` again, a new try, a new job.
Where "the job is quiet" is known: the place that today closes a trigger's job when it was answered (`triggers/close-when-answered.ts`, `closeIfAnswered`) has the same question. Use its function for "nothing runs or waits here"; report the line if it must be exported.

**4. `tools.ts`**: two `OwnTool`s for the engine and for MCP: `tasks.finish { result }`, `tasks.block { reason }`. They work only in a run that belongs to a running task of this agent (above: by the run in a Direct chat); the task comes from the run, there is no id argument. They **note** the answer in `answer`; the state changes when the work is quiet, so a tool call in the middle can't end a task whose agent goes on working. The last call counts.

## Part B: one edit
`domain/approval-store.ts`: `approvalView` adds the ref `{ kind: 'task', taskId }` when the approval's run belongs to a Score task (above). That is all the board needs: `withApproval` (`domain/tasks.ts`) then shows the task in Needs you with the card, and takes it back when it is answered. The file has 361 lines: at most 12 more, the question itself is a function in `score-tasks/`.

## Tests (`apps/server/test/score/tasks-at-work*.test.ts`)
With the real dispatcher, the Score engine with `FakeProvider`, and a fake Hermes port.
- **Property, the big one:** random boards with links, 3 agents, random endings of turns, Stops, pauses, cards, busy chats, and crashes at every await, then recovery: a task is never worked on twice at once; no try is started twice; an agent has at most one running task; a dependant starts only after all it waits for are done; at rest, no task is `running` without a live turn; nothing that may start stays ready for ever.
- **Property:** the same board with Score and with Hermes agents ends in the same states.
- **Direct chat, property:** ordinary questions of the person before, during and after a task, in random order: no reply, failure, card or `tasks.finish` of theirs changes the task.
- 100 wakes while the chat is busy: one row in `room_queue`, `tries` unchanged, nothing throws. The call is skipped by the person: the task is `todo` and isn't queued again.
- Three tasks for one group chat with nobody there: each job closes and the next one starts, also after a failure.
- Restart in each state, also between `tasks.finish` and the end of the work. Two starts of the server's recovery.
- A person moves a card by hand while it is worked on: `complete` while running asks for Stop first (409 with the sentence).
- The assignee is changed while ready (goes on with the new one), while running (409).
- A task tool from a run without a task (an ordinary turn in the task's own Direct chat included), from another agent's task, from a helper (R4-7): unknown tool or "This isn't your task."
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
