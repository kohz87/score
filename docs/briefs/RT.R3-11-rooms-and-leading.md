# RT.R3-11 - Score agents in rooms, handing off and leading

Read `RT.R3-0-overview.md` first, then RT-runtime 2.5, 3.1, 7.5, and `RT.R2-9-direct-only.md`, whose refusals this task lifts. **Goal:** a Score agent is a full member of a team: in rooms, in exchanges, as a worker and as the lead.
**Review: full** (capabilities). Starts after 9, 10 and R2-9. Paths are under `apps/server/src/`.

## Part A: new files

**1. `runtimes/score/tools/hand-off.ts`**: the exchange tools for a Score agent's turn. The names, fields and descriptions follow what the Hermes plugin gives its agents (`hermes-plugin/score_bridge/exchanges.py`, read it, don't change it), as own tools (`{ tool: 'own' }`), so they pass the gate as row 3.
- The turn comes from the engine: `turnById(sqlite, caller.turnId)`; no capability, no token, and none is minted. The model never sees the word.
- `stageAction(sqlite, { turn, commandId, action, channel: 'bridge' }, now)` with `commandId = <requestId>`: the same call staged again after a retry is one action (`exchange_actions` is unique on turn and command). `channel` keeps its value `'bridge'`, which means "given by a tool, not by a block in the text": the column's CHECK knows only `bridge` and `block`, and a rebuild for a name isn't worth it. Say so in a comment.
- The answer is the receipt, as text. A refused action is an error result with the exchange's own sentence.
- Tools are listed only in a turn that has an exchange. A turn that ends without an action settles as today (`settle-turn.ts`); a block in the text of a Score agent isn't read as an action.

**2. `runtimes/score/tools/lead.ts`**: `orch.*` for a lead's turn. `domain/orchestration` stays the only judge.
- When a lead attempt is sent, `executor-send.ts` mints a capability as today, and `StartRunRequest.render(stored)` would put it into the text. For a Score lead the dispatcher hands it to the engine **beside** the input: it stays in memory for the turn, is registered with the redactor, and is added by `lead.ts` to the arguments of `handleTool(agentId, tool, raw)`, together with `commandId = <requestId>`.
- The text for a Score lead says which tools there are and never holds the capability. If a model writes a field `capability`, the call is refused (10).
- After a restart the memory is gone and the turn is over; a new dispatch mints a new one and expires the old, as today.

## Part B: edits
1. `packages/contract/src/engines.ts`: `score` gets `rooms`, `lead`, `worker` and `approvals` `true`. **The last commit of the task**, with everything else green before it, so that one line turns the feature on. (The lead makes this contract edit.)
2. `domain/exchanges/actions.ts`: only if a helper must be exported. `domain/exchanges/context.ts`: `howToAct` gets a third text, for an agent with in-process tools; `jobRunInput` doesn't mint an xtc capability for one. Hermes' and Codex' texts stay byte for byte (a snapshot test, written first).
3. `domain/room-agents.ts`: `joinsRooms` answers from the capability; `DIRECT_ONLY` and its sentence go when nothing uses them any more (audit, with the search as proof). The everyone room includes Score agents from now on: a person's own rooms don't change by themselves; the everyone room does, as when any agent is added.
4. `domain/routing-dispatch.ts` (tight): only lines out. A turn for a Score agent in a room is admitted by `hasPlace`; no xtc.
5. `domain/orchestration/supported-agents.ts`: the lead check is `capabilitiesOf(…).lead`, as is `worker` for steps. `executor-preflight.ts`: the checks `listener`, `lead_mcp_access`, `lead_mcp_token` and `tool_readiness` are asked for a Hermes lead only. A Score lead is ready when: its provider has a usable key, its model is known, and it isn't blocked by an unconfirmed sandbox: "The lead's provider has no usable key." It needs no MCP switch: leading is the right the run itself gives.
   `executor-dispatch.ts`: the capability goes to the engine, not into the text.
6. The engine's refusal "Score agents work in their Direct chat only for now." (R2-5, step 2) goes; the check that a room has this agent as a member takes its place. Report the edit; `engine.ts` belongs to 9, so it is made by agreement in the merge.

## Tests (`apps/server/test/score/team*.test.ts`, `apps/server/test/orchestration/score-lead*.test.ts`)
- **Property:** random exchanges between a Hermes, a Codex and a Score agent (fakes): the state after each hand-off is the same whichever engine made it; a doubled call stages one action.
- **The capability is nowhere:** after a whole orchestration with a Score lead, search every table, event, log line, prompt sent to the fake provider and tool result for it: only its hash, in `orc_capabilities`. The same for `xtc_`: none was minted.
- A Score agent that isn't the lead calls `orch_start`: unknown tool. A lead's turn that has ended, was replaced or was stopped: refused by the capability's own rules, unchanged.
- A Score lead with a Codex worker and a Score worker: plan, steps, a check, a vote, the end; with remote mode off and no MCP token. A Hermes lead: all four checks still asked, all old tests unchanged.
- `off`, Stop, budget pause and the 20-generation limit with a Score worker. A worker waiting for a card: the orchestration shows it as waiting, not as stalled, and its place is free.
- Team size: more Score agents woken at once than places: the others stay pending and run later.
- The rows "R2: direct only" in the tests of R2-9 change to the new behaviour; each changed assertion is listed in the report with its reason. No test of a fixed bug is among them.

## Invariants
`R3-11a`: a capability of a Score lead is never in a prompt, a transcript or an event (PROPERTY-TESTED). `R3-11b`: leading, working and rooms depend on `ENGINE_CAPABILITIES` alone (PROVEN (static check): the comparison counts go down). `R3-11c`: a hand-off has the same effect from every engine (PROPERTY-TESTED). Existing rows on exchanges and orchestration are extended by a Score agent in their generators.

## Bugs that could come back
A capability in a stored text (`fixed-bugs-1` #56, `server-contract.md` rows 20, 34); two turns with one turn id, the second dropped (`fixed-bugs-4` #74); a lead counted ready that can't act (`executor-preflight` tests); a turn that waits forever without a word (`docs/bugs/v2.md` rows 32, 37).

## Out of scope
New orchestration rules, schedules and tasks (R5), subagents (R4), the web.

**Done when** a Score lead finishes a job with two workers in fake mode and no secret of it is stored anywhere.

**Rules:** the block at the end of `RT.R3-0-overview.md`, word for word.
