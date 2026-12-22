# RT.R4-8 - Sub-agents: limits, status rows, cost and the pause

Read `RT.R4-0-overview.md` first, then `docs/briefs/SA-subagents.md` and `domain/subagents.ts` (211 lines). **Goal:** the limits, cards and the pause that exist for Hermes' subagents hold for Score's helpers, with the same tables and the same routes.
**Size 1 h. Review: light.** Starts after 7. Paths are under `apps/server/src/`.

## Part A: one new file, `runtimes/score/sub-agents/limits.ts`
```ts
export function admitChild(sqlite: DatabaseSync, child: { id: string; jobId: string; agentId: string; goal: string }, now: string):
  { start: true; drafts: DomainEventDraft[] } | { start: false; reason: string; pause: boolean; drafts: DomainEventDraft[] }
export function endChild(sqlite, id: string, end: { state: 'done' | 'failed'; usd: number | null; tokens: number | null }, now): DomainEventDraft[]
```
- `admitChild`, in one transaction: `effectiveLimits(sqlite, agentId, jobId)`; off: "Subagents are off in this job: do the work yourself."; total reached: refuse; else `startSubagent`, which counts once per id and sends the row.
- **How many at once:** `delegate` starts at most `maxConcurrent` helpers of its call at a time; the others wait their turn in the call. The number is read again before each start, so a limit made smaller while it runs holds from the next one.
- **Total reached in the middle:** helpers that run go on, the rest are "(not started): this job has used all 20 of its subagents". The job pauses by today's way (`subagent_total`, 0109): the card "Allow N more" is the existing one. `startRoomThreadCount` is called for a new request in a room's own thread, as for Hermes.
- `endChild`: `endSubagentRow`, `setSubagentCost`. Cost and tokens are the sum of the helper's own model calls, added up while it runs. One call without a known price: `usd` null. **Never 0 for "not known".**
- The parent's run keeps the whole cost, helpers included (they are calls of that run). The helper's figure is a part of it and is never added again: check Reports and the job's spend for both (`domain/run-spend.ts`, `domain/spend.ts`).

## Part B: edits
1. `domain/subagents.ts`: `subagentRule`'s sentence is reused as the `helpers` part of the prompt (task 1); its words fit both engines. A change of the words needs the Hermes tests to stay green.
2. `domain/subagent-rows.ts`: `waitingOnYou` looks at `approvals.hook_session_id = subagents.id`: right for Score's rows since task 7; add the test. `endRunningSubagentsOf(jobId, profile)` is used at a run's end and by recovery. **Look closely:** it ends every running row of this agent **in this job**. With Score, two turns of one agent in one job never overlap (one session, one turn at a time); prove it by a test, or add the run to the condition.
3. `http/subagent-setup.ts`: `GET /api/subagent-setup` lists only agents whose engine needs the setting (Hermes). `GET/PUT /api/agents/:id/subagents` answers `control: 'limits'` for Score with model, iterations and time null; a `PUT` with one of these three for a Score agent: 422 `unsupported`, "Helpers of this agent use its own model."

Reused without a change: `PUT /api/jobs/:id/subagents`, the `/subagents` command, `GET /api/jobs/:id/subagents`, the events `subagent.upserted` and `subagents.changed`, `bold/subagents/*`.

## Tests
- `apps/server/test/score/sub-agent-limits.test.ts`. **Property:** random limits, changes of limits while running, random ends and crashes: never more at once than the smaller of agent and job limit; `subagents_used` equals the number of rows started in this count; no row stays `running` after its run has ended.
- Off for the agent, off for the job, total 1 with 5 tasks, "Allow 3 more" and the next turn.
- The same helper admitted twice counts once.
- **Cost, property:** the run's total equals the sum of its calls whatever the helpers did; a call without a price makes the helper's and the run's cost unknown; Reports count nothing twice.
- A restart while 3 helpers work: 3 rows `failed`, the numbers stay.
- All existing sub-agent tests: unchanged and green, the Hermes ones included.
- Report: rows and events for 16 helpers (they go to every open tab).

## Invariants
`R4-8a`: helpers at work never pass the smaller of the two limits (PROPERTY-TESTED). `R4-8b`: a helper is counted once (PROVEN (database): the primary key, with the test). `R4-8c`: a run's cost holds its helpers' cost exactly once (PROPERTY-TESTED). `R4-8d`: when a run has ended, no helper row of it says `running` (PROPERTY-TESTED).

## Bugs that could come back
Part of a cost shown as all of it (adversarial review 10); a failed call stored as $0 (review 9); a card that keeps a job open after its run ended (`docs/bugs/v2.md` rows 48-59).

## Out of scope
New limits, a model for helpers, the look of the cards.

**Done when** the existing cards show Score's helpers without a change on the web.

**Rules:** the block at the end of `RT.R4-0-overview.md`, word for word.
