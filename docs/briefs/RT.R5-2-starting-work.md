# RT.R5-2 - Starting work: one function for triggers, schedules and tasks

Read `RT.R5-0-overview.md` first, then `domain/triggers/queue.ts` (239 lines). **Goal:** "start a job in this chat with this text for this agent, or let it wait its turn" exists once.
**Size 1 h. Review: full** (triggers of real services use it). Starts after 1, also before R3-15. Beside 4. Paths are under `apps/server/src/`.

## Part A, a pure move, a change of its own
Out of `domain/triggers/queue.ts` into `domain/work/start-work.ts` and `domain/work/queue.ts`, unchanged. `domain/triggers/queue.ts` re-exports what `http/triggers.ts` and `trigger-calls.ts` import; delete the re-export in part B if nothing else uses it (search as proof).

## Part B: one step more general
```ts
export interface WorkCall {
  kind: 'trigger' | 'schedule' | 'task'
  startedBy: string   // trigger id, rj_…, st_…   (room_queue.trigger_id)
  callId: string      // webhook id, due time, try (room_queue.webhook_id)
  roomId: string
  agentId: string | null      // null: the room's lead, as for triggers
  title: string; opening: string; source: JobSource
  spendCapUsd: number | null  // trigger: today's constant; schedule: what a person set; else null, no cap
  model?: PinnedModel         // R5-3: a job pinned to a model
}
export function startWork(sqlite, call: WorkCall, now): { jobId: string; messageId: string; drafts }
export function takeCall(sqlite, call: WorkCall, now): { started: true; jobId; drafts } | { started: false; queueId; drafts } // as today
```
Differences between the kinds, all of them, in one table in the code:

| | trigger | schedule | task |
|---|---|---|---|
| Author of the opening message | you, as today | you, with the source card "Repeats: every Monday 09:00" | you, with "Task T-12" |
| Who gets the turn | the lead | the job's agent | the assignee |
| Still wanted when its turn in the queue comes? | the trigger isn't deleted | the job isn't removed or turned off | the task is still `ready`, its `tries + 1` is this call, and its agent has no running task |
| Where the start is recorded | `trigger_calls` | `score_fires` | `score_tasks`: job, message, `tries + 1` |
| The person skips it in "Next up" | `trigger_calls` without a job | the fire is `skipped` | the task goes back to `todo`, `wanted = 0`; else the next wake would queue it again |
| Its job ends | as today (`closeWhenAnswered`) | by itself, see below | by itself, see below |

- "Still wanted", "record the start" and "skipped" are three small functions per kind, handed in as `WorkKind` objects: `queue.ts` knows no table of 3 or 5. 3 and 5 write theirs.
- **Group chat:** as today: a new job, or the queue when one is running (decision 164). An agent that isn't in the room: refused with "This agent isn't in that chat."; nothing is queued.
- **Direct chat:** its own thread (the default job): no new job and no queue of jobs; the message is stored and `reserveMessageRun` puts the turn behind whatever waits there. So the agent remembers the last time; say so in the report, 8 shows it as a hint.
  The default job never ends and also holds the person's ordinary talk. So in a Direct chat a fire or task is followed by its opening message, its `run_id` and the turns that follow from them (`message_runs.chain_id`), **never by `job_id`**, and no spend cap is written on the default job: it would stop ordinary talk. A cap with a Direct chat is refused.
- **A schedule's or task's job in a group chat closes** when its last turn ended cleanly and nothing is open; after a failure or a Stop it closes once the reason is stored on the fire or task. New: `domain/work/close-work.ts`, `closeWork(sqlite, jobId, now)`, with the "nothing is open" question of `closeIfAnswered` taken out as a function both use. 3 and 5 call it after they stored the result, in the same transaction. Without it the second fire waits in "Next up" until a person ends the first job.
- The model: today's per-chat model choice (`domain/chat-models.ts`) can't be used, it would change the chat for good. Look at how `reserveMessageRun` carries a model; if it can't, report what is missing and leave the field out: 3 then refuses pinned models for Score's jobs until the lead has added it.
- The opening text of a schedule and a task is the person's own and isn't redacted a second time; a trigger's is redacted before, as today.
- The caller starts the dispatcher after the commit, as `http/triggers.ts` does.

`close-when-answered.ts` and `report-back.ts` find their trigger by joining `triggers` on the source's id, so jobs of the other kinds give no row there: `closeWork` is their only way to close by themselves. Show that by a test, and add `kind = 'trigger'` to the condition only if a test needs it.

## Tests (`apps/server/test/domain/work/*.test.ts`)
- **Property, old against new:** random sequences of trigger calls, job ends, skips and deletions, once through the old functions (kept in the test as a copy) and once through the new ones: same rows, same events, ids and times apart.
- **Property, all kinds:** random calls of the three kinds into three chats: at most one running job per group chat; each call starts once or is dropped with a reason; order within a chat is kept; a call that is no longer wanted never starts.
- **Closing:** two fires of one job in one group chat, nobody there: the second starts by itself after the first ended, after it failed, and after Stop. With a card, a question, a hand-off or another turn open, the job stays open.
- A person's question in a Direct chat before, during and after a fire: it belongs to neither the fire nor a task.
- Skip, for each kind: the call doesn't come back by itself.
- An archived chat, a deleted chat, a chat being rewound (`rewindingRooms`), a held installation (frozen): nothing starts, and the call says why.
- A crash after the commit and before the dispatcher: the next start does the turn (today's recovery of `message_runs`; show it for each kind).
- Every trigger test stays unchanged.
- Report: lines moved, lines added; time of one `takeCall` with 100 waiting.

## Invariants
`R5-2a`: a group chat runs at most one job (PROPERTY-TESTED; the rule of decision 164, now for all kinds). `R5-2b`: a call starts at most one job (PROPERTY-TESTED, PROVEN (database) for fires by R5-1c). `R5-2c`: a queued call that nobody wants any more never starts (PROPERTY-TESTED). `R5-2d`: finished work of a schedule or task never keeps a group chat busy (PROPERTY-TESTED).

## Bugs that could come back
A message accepted while a chat is being rewound (`fixed-bugs-2` #9, #48); duplicate work from two starts at once (`fixed-bugs-1` #41); a restart that runs a crashed action again (`fixed-bugs-1` #10).

## Out of scope
What triggers do, recipe schedules (they start a workflow run, not a turn), the screens.

**Done when** the old-against-new property holds and 3 and 5 can write their `WorkKind`.

**Rules:** the block at the end of `RT.R5-0-overview.md`, word for word.
