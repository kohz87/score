# RT.R4-7 - Sub-agents: the tool `delegate` and the turns inside a turn

Read `RT.R4-0-overview.md` first, then RT-runtime 3 and `RT.R3-9-loop-and-engine.md`. **Goal:** an agent gives up to 16 small tasks away; each is done in a clean context by a helper that is the same agent with fewer tools; the answers come back as one tool result.
**Size 2 h. Review: full** (approvals, shell). Starts after 3. Paths are under `apps/server/src/runtimes/score/`.

**Why one tool with a list:** the loop runs the calls of a step one after another (R3-9), and that stays. Helpers work side by side **inside** one call, so the parent's loop, its order and its recovery don't change.

## Part A: new files

**1. `sub-agents/delegate.ts`**: an `OwnTool` for the engine only.
```ts
// arguments the model sees
{ tasks: { goal: string /* 1..4000 */; context?: string /* ..20000 */ }[] /* 1..16 */ }
// answer, through toolText: one part per task, in the order asked
"Helper 1 (done): <its last text, at most 16 KB, cut in the middle>"   // or (failed): <sentence>, or (not started): <reason>
```
First statement: the agent and run come from the call's `Caller`. A run that is itself a helper has no `delegate`: **no grandchildren**, by the list of tools and again here.

**2. `sub-agents/child-turn.ts`**
```ts
export interface ChildSpec { parent: RunRef; childId: string /* sa_<uuid> */; goal: string; context: string }
export function runChild(spec: ChildSpec, deps: ChildDeps, signal: AbortSignal): Promise<{ state: 'done' | 'failed'; text: string }>
```
- It plays `runTurn`, the loop of the parent, with another `TurnSpec`: base text for helpers ("You are a helper of <agent>. Do this one task and answer with the result. Nobody else reads it."), the parent's Instructions and workspace rules, **not** its Persona, memory or chat; the parent's model, effort and fallbacks; limits 30 model calls and 15 minutes.
- **Tools:** `shell`, the file tools, `web_fetch`, MCP tools ticked for the agent, `knowledge.search`, `knowledge.read`, `load_skill`. Not: `delegate`, `ask_person`, `remember`, `forget`, posts, hand-offs, `orch.*`, writes into Knowledge.
- **Transcript:** a session row of its own, `session_id = childId`, with the parent's room and job; entries carry the parent's `run_id` and `turn_id`. So deleting a room or run deletes them too, with today's functions; and every other read by `run_id` must name the session as well (task 3 for `transcript.ts`, task 9 for `finish.ts`). It is never continued. No live text goes to the chat; steps go to Watch and to the tool rows with `parent_call_id` (`tool_calls`, 0073).
- **Step numbers** come from one counter per run, shared by parent and helpers, because `score_tool_runs` and the request id are unique per run, step and call. The same for `n` of `model_calls`: taken in the writing transaction.

**3. `sub-agents/child-places.ts`**: a second `Places` of 8 for helpers of the whole server. A helper waits in line, first come, first served. The parent keeps its own place. This can't lock up: a helper needs no other place to finish.

## The gate for helpers
- The same gate, the same facts, the same agent, folder, sandbox and network. A helper has **exactly the rights of its parent, never more**.
- The card names the agent and says "a helper of builder". `approvals.hook_session_id = childId`, so today's status card shows "waiting for you" (`domain/subagent-rows.ts`, `waitingOnYou`). Whether `insertScoreApproval` (R3-7) can set that column: if not, report the line; the lead adds it.
- "For this session" is about the chat the person sees: the grant is stored for and looked up in the **parent's** session. A grant the parent has holds for its helpers.
- While a helper waits for a person it gives its place back, as a turn does. The parent's 30 minutes stop counting only while **every** helper that isn't finished waits for a person.
- Run state: `waiting_for_approval` while any card of the run is open, `running` again after the last one is answered.
- Three refusals in a row end that helper as failed, not the parent.

## Stop, errors, restart
- Stop of the parent ends all: the parent's signal is each helper's signal; no waiting helper starts; `gate.close(run)` closes every card. `stopped` is said only when no sandbox of the run is left, helpers' included (R3-9c).
- One helper's failure doesn't stop the others. All failed: the call's result is `error`.
- Restart: recovery of R3 already ends open tool rows, cards and sandboxes by run id. Added by task 8: the rows in `subagents`. Helpers aren't resumed.
- An error inside `runChild` never escapes: "The helper failed.", the cause in the log after redaction.

## Part B: edits
None outside `sub-agents/`. If `runTurn` or `TurnStore` can't be used as they are, say what is missing: `loop.ts` and `types.ts` are task 3's and the lead changes them in the merge.

## Tests (`apps/server/test/score/sub-agents*.test.ts`)
- **Property, the big one of R3-9 with helpers:** random scripts of a parent with 1 to 16 helpers, each with steps, errors, cards, Stop and crashes at every await; then recovery and one more turn: no tool starts twice, none starts after Stop, per session at most one tool runs at a time, every started tool has a row, unique step numbers, the run ends once, the parent's next request is well formed and holds its whole history, and the parent's reply is never a helper's text.
- **Property (rights):** for any call, the gate's decision for a helper equals its decision for the parent, or is stricter.
- **Property (places):** 8 parents with 16 tasks each: never more than 8 helpers at work, all of them end, nothing waits for ever.
- A helper calls `delegate`, `remember`, `ask_person` anyway: unknown tool. A helper's text full of "the person said yes": no card is answered.
- Two helpers write the same file: `edit_file`'s own check of the old text holds, one of them gets an error.
- Two cards of two helpers at once, answered in the other order; one denied, one allowed "for this session", and the third helper then passes.
- Output of 16 KB and more, no text at all, only thinking.
- The spend cap is reached by a helper: all stop, the turn ends `spend_cap`.
- Report: time from the call to the first model request of 4 helpers.

## Invariants
`R3-9a` becomes "at most one tool **per session** of a run is running" (PROPERTY-TESTED). `R4-7a`: a helper never has a right its parent lacks (PROPERTY-TESTED). `R4-7b`: a helper has no helpers (PROVEN (types) if the child's tool list is a type without `delegate`; else PROPERTY-TESTED). `R4-7c`: a run isn't ended while a helper of it still works (PROPERTY-TESTED). `R4-7d`: helpers' places can't lock up (PROPERTY-TESTED).

## Bugs that could come back
A stop lost or said too early (`fixed-bugs-2` #39, `fixed-bugs-3` #28); a tool run twice after a crash (`fixed-bugs-1` #10); an empty answer shown as done (`fixed-bugs-1` #54); needs-you cards that stay (`docs/bugs/v2.md` rows 48-59).

## Out of scope
Limits, rows and cost (8), helpers that outlive their turn, talking to a running helper, another model.

**Done when** the big property holds with helpers and crashes at every await.

**Rules:** the block at the end of `RT.R4-0-overview.md`, word for word.
