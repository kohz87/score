# RT.R3-9 - The loop with tools; places, stop and recovery

Read `RT.R3-0-overview.md` first, then RT-runtime 3 whole. **Goal:** model, gate, tool, result, model, until the agent is done; and at any moment a Stop or a restart that tells the truth about what ran.
**Review: full** (shell, approvals). Starts after 7, 8 and R2-5; 4 for the clean-up. Paths are under `apps/server/src/runtimes/score/`. It takes over the files of R2-4 and R2-5.

## Part A: new files

**1. `tool-step.ts`**: runs the calls of one step, **in order, one at a time**. It imports no runner and no database; all is handed in.
```ts
export interface ToolDeps {
  gate: Gate; table: NameTable // of the request these calls answer
  runners: Record<CheckedCall['tool'], ToolRunner>
  results: { started(call: AskedCall, preview: string): Promise<void>; done(call: AskedCall, result: ToolResult): Promise<void> }
}
export function runStep(calls: readonly AskedCall[], deps: ToolDeps, signal: AbortSignal): Promise<'done' | 'stopped'>
```
1. Call 17 and later: "Only 16 calls fit in one step. This one didn't run." They get results, never a gate.
2. `gate.ask`. `refused`: its text is the result, `state: 'error'`. `stopped`: this call and the rest get no result now (the builder of 8 adds them).
3. `run`: `results.started`, then the runner. The loop makes each `AskedCall` from a `ToolCall` of the provider's reply (`types.ts`) with run, step and call number. Anything a runner throws becomes `error`, "The tool failed.", with the reason in the server's log after redaction.
4. `gate.ended` with the result's own `state` and the stored result, in that order, before the next call. A result that can't be stored ends the turn: no further call runs.
A refused call doesn't end the turn. **Three refusals by the person in a row do:** `failed`, `not_allowed`, "I stopped, because you didn't allow what I tried." It keeps an agent from asking on and on.

**2. `tool-views.ts`**: `tool_calls` rows with `call_id`, `preview` (`redactBounded`, 500) and `result_preview` (500 characters), `log.line`, live activity and Watch frames, by the same functions as coding turns (`runtimes/coding/translate-events.ts:88-161`). Identity `score:<runId>:<n>`. These are for people: the chat's stricter `redact` applies, not `redactKeys`. No new stream event.

## Part B: edits
1. `types.ts`, `sentences.ts`: `TurnErrorCode` gains `step_limit` "I stopped after 50 steps. Send "continue" to keep going." and `not_allowed` (above). `TurnStore` gains `commitStep(n, { text, calls, usage })` with the calls in the entry, `addResult`, `waiting(on: boolean)`.
2. `loop.ts` (split before 450 lines): after a good `tool_calls` finish: `commitStep`, `runStep`, next request. Text before the calls is kept as shown. **50 model calls a turn**, all tries counted; the 50th may answer but its calls don't run. The 30 minutes stop counting while the gate waits for a person, and only then.
   Retry (13 #7): a new step may be retried as in R2 while nothing **of this step** was shown and none of its tools ran; a step whose tools ran is never sent again. A fallback stays for the rest of the turn.
3. `turn-store.ts`, `transcript.ts`: role `tool` entries with `toolText` output; `step` filled. A result is stored once per call. The assistant entry with calls is committed **before** the first gate question, so a restart knows what was wanted.
4. `engine.ts`: `deliverDecision` is `gate.answered`; `answerQuestion` goes to task 10's question tool; `workspaceOf` gives the profile's folder; `hasPlace` is false for an agent whose old sandbox isn't confirmed gone.
   **Places while waiting:** `waiting(true)` gives the place back; `waiting(false)` takes one again, first come, first served, ahead of new turns, as the `resume` of the gate's step 6, so always before a tool starts. A turn that waits for a place can be stopped. A place is never given twice.
5. **Stop** (3.4), in this order: mark the run as stopping (the gate's step 7 then refuses), abort the model call, `gate.close`, sandbox `stop`, `closeRunApprovals`, `closeRunQuestions`, save the text, end the run `cancelled`. The answer is `stopped` only when no sandbox is open, else `unconfirmed`; the reply then says "Stopped. Score is still making sure the last command has ended." and the agent takes no new turn until it has. `web_fetch` and MCP calls are aborted; what the other side did is unknown, and the result says so (`state: 'unknown'`).
6. **Recovery** (3.5), before anything is admitted, only `runtime = 'score'`: `cleanUp` of task 4 (and 14), then in one transaction per run: started rows of `score_tool_runs` become `unknown`, open `tool_calls` rows `error` with "Score restarted; whether this finished is unknown", approvals closed `run_ended`, questions closed, text saved, run `interrupted`. No result entry is written here: the builder adds it. Running it twice changes nothing. Agents in `blocked` stay without a place; the rest of the team starts.
7. `finish.ts`: a run ends once, also from `waiting_for_approval`. `fake-provider.ts`: scripts with calls: `[fake:tool]`, `[fake:dangerous]`, `[fake:lead]`.

## Tests (`apps/server/test/score/tools-loop*.test.ts`)
With `FakeProvider`, a fake sandbox that records starts and ends, the real gate and a real database in memory.
- **Property (13 #7, #9, #12 together):** random scripts of steps, calls, errors, decisions, Stops and crashes at every await, then recovery and one more turn: no step is sent again after its tools ran; no tool starts twice, out of order, after Stop, or while another runs; every started tool has a row; the run ends once; the next request is well formed.
- **Property (places):** 20 turns, 8 places, random waits: never more than 8 working; every turn that got its answer gets a place; none is lost after a throw.
- Stop at each of: model text, waiting for a card, waiting for a place, between permission and start, in a command, while the result is stored. Docker that doesn't confirm: `unconfirmed`, no new turn, then released.
- 50 and 51 steps, 16 and 17 calls, three refusals, an hour of waiting (fake clock) that doesn't use up the 30 minutes.
- Recovery with one open run of each engine: only the Score one is touched. A daemon that hangs: the server starts within the limit, and other agents work.
- 13 #15 for tools: keys planted in output, arguments, file text and errors are in no table, event or log.
- All of R2-4's and R2-5's tests pass unchanged; the one on "13 calls" is kept for a turn without tools.
- Report the loop's own time per step, without model and tool.

## Invariants
13 #7 (extended), 13 #9 end to end, 13 #15 for tools (PROPERTY-TESTED). `R3-9a`: at most one tool of a run is running (PROPERTY-TESTED). `R3-9b`: a turn holds a place while it works and none while it waits for a person (PROPERTY-TESTED). `R3-9c`: `stopped` is said only when no sandbox of the run is left (PROPERTY-TESTED). `R3-9d`: an agent with an unconfirmed sandbox takes no turn (PROPERTY-TESTED). `server-contract.md` row 14 (`running` and back) is extended by a test.

## Bugs that could come back
A stop reported too early or lost (`fixed-bugs-3` #28, `fixed-bugs-2` #39); a process surviving a restart (`fixed-bugs-2` #61); a success closed wrongly at restart (`fixed-bugs-3` #44, #55); a crashed action run again (`fixed-bugs-1` #10); recovery taking another engine's runs (`docs/bugs/v2.md` row 34).

## Out of scope
Parallel tools, subagents, resuming a turn, compaction, how tools look on screen.

**Done when** the big property test holds with crashes at every await.

**Rules:** the block at the end of `RT.R3-0-overview.md`, word for word.
