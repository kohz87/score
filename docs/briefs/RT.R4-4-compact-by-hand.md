# RT.R4-4 - Compact by hand, and the context meter

Read `RT.R4-0-overview.md` first, then `http/session-compaction.ts` (240 lines) and `packages/contract/src/compaction.ts`. **Goal:** the button and the meter of today work for a Score agent, with the routes of today.
**Size 1 h. Review: light.** Starts after 3. Beside 7. Paths are under `apps/server/src/`.

## Part A: new files

**1. `runtimes/score/compact-run.ts`**
```ts
export function compactByHand(deps: ScoreEngineDeps, ask: { agentId: string; sessionId: string; keepRecent: number }, signal: AbortSignal): Promise<CompactSessionResult>
```
- A summary a person asked for has **a run of its own**: `turn_id` null in its entry (0117 allows that only for a summary), `runtime = 'score'`, no message, no `message_runs` row, so it isn't counted as a turn by rewind, reports of answers or run speed. It takes a place like any turn; no place: `failed`, `session_busy`.
- Refused with `session_busy` while a turn of this session is waiting or running. The route's `compactingSessions` hold keeps new turns out meanwhile; the engine checks again in its own transaction.
- The plan and the call are task 3's functions with `keep.turns = keepRecent`. Nothing worth covering: `nothing`.
- The spend cap of the job counts here too; over it: `failed`, `compact_failed`.
- The run ends once, by `finish.ts`. A restart in the middle: the run is `interrupted`, no summary.
- Answer: `compacted { before, after, summary }` with messages and tokens, both by Score's own estimate, and the summary for the memory note.

**2. `runtimes/score/session-context.ts`**
```ts
export function sessionContextOf(sqlite: DatabaseSync, facts: { agentId: string; sessionId: string; window: number | null; system: SystemTexts; tools: ToolSpec[] }): SessionContextReading | null
```
- The request the **next** turn would send without its new message, built by the same functions as a real one (`buildSystem`, `toolSpecs`, `liveEntries`): never a second way of counting.
- `parts`: `system_prompt` (base, persona), `rules` (instructions, workspace rules), `tool_definitions`, `mcp`, `skills`, `memory`, `subagent_definitions`, `conversation`. A part with 0 tokens isn't listed.
- `used`: when the session's last good call reported its input tokens, that number plus the estimate of what came after it (`provider_usage_plus_estimate`); else the estimate (`local_estimate`). After a rewind or a compaction: only the estimate, because the reported number is about another text.
- `window` from the provider's model list or null; `autoCompactAt` = 80% of it.
- No session yet: null, and the route answers as it does today for a chat without one.

## Part B: edits
1. `http/session-compaction.ts`: only if it assumes Hermes somewhere. Known so far: comments, and the sentence of `bridge_unavailable`. The memory note must also be written for the automatic summary of task 3: listen where the event is made, not in a second place. Keep the file under 300 lines.
2. `http/agent-context.ts`: the cached reading's stamp must change when a Score session changes: use the highest `seq` and the last `rewound_at` of the session.
Wiring into `engine.ts` (`compactSession`, `sessionContext`) is task 9's.

## Tests
- `apps/server/test/score/compact-by-hand.test.ts`: the happy way through the real route with `inject()`; `nothing`; busy; no place; a stop of the server in the middle; the same command id twice; keepRecent 1 and 20.
- A person's summary between two turns, then a rewind to before it: the old text is back. Rewind counts don't see the run.
- **Property:** for random sessions the sum of the parts equals the estimate of the request that the next turn really sends (compare with what `FakeProvider` gets).
- The meter after a rewind doesn't use the old reported number: show it failing with it.
- Reports: the run's cost is in the agent's total and in no "answers" count.
- All tests of the two routes for Hermes agents: unchanged.
- Report: time of one reading for a session of 2,000 entries (the page asks often).

## Invariants
`R4-4a`: the meter counts the request that would really be sent (PROPERTY-TESTED). `R4-4b`: a person's compaction is never counted as a turn (PROPERTY-TESTED). `R4-4c`: a turn and a compaction of one session never run at the same time (PROPERTY-TESTED, both orders).

## Bugs that could come back
A compaction that reported success and stored nothing (`fixed-bugs-2` #95); a room left held after a crash (#34); a message accepted while the session was held (#48).

## Out of scope
A settings page for the 80%, compacting several agents at once, the look of the meter.

**Done when** both routes answer for a Score agent as their tests expect of Hermes.

**Rules:** the block at the end of `RT.R4-0-overview.md`, word for word.
