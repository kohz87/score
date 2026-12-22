# RT.R2-9 - A Score agent works in its Direct chat, and nowhere else yet

Read `RT.R2-0-overview.md` first, then RT-runtime 2.5, 3.1 (last part) and 3.2. **Goal:** the places that take "not a coding agent" to mean "a Hermes agent" ask for the capability instead, and a turn waits quietly for a place.
**Review: light**, but part B 3 and 4 **full**: they decide who gets an exchange capability. (No key, no money; the engine of task 5 refuses again on its own.) Starts after task 1. Beside 7, 8, 11. Paths are under `apps/server/src/`.

## What goes wrong without this (rows R2.1 and R2.3)
- `ensureTeamRoom` and `syncTeamRoomMembers` put **every** agent in the everyone room, so a Score agent would be handed work there.
- The dispatcher makes an exchange capability for every agent that isn't a coding one, and `jobRunInput` tells it to call `score_handoff`. A Direct chat routes with exchanges too, so a Score agent would be told to use tools it doesn't have.
- `choose()` in `http/chat-models.ts` looks a Score agent's model up in Hermes's list.
- `assertOrchestrationWorkers` and `validateWorkflowAgents` let every agent that isn't a coding one lead and take steps.

## Part A: new files (Haiku)
`domain/room-agents.ts`:
```ts
/** Whether the agent's engine lets it be in a room with others. An engine that isn't run any more: true, as today. */
export const joinsRooms = (sqlite: DatabaseSync, agentId: string): boolean   // capabilitiesOf(...)?.rooms ?? true
export const DIRECT_ONLY = (names: readonly string[]): string                 // the one sentence, below
```
Sentence: "builder works in its Direct chat only for now." For more: "builder and designer work in their Direct chats only for now." Error: `422 unsupported_agent`.

## Part B: edits (Sonnet)
**Always ask `capabilitiesOf` or `joinsRooms`; never compare with an engine's name** (`scripts/engine-comparisons.test.mjs` counts them, and the counts only go down). Report each new count; the lead changes that file.

1. `domain/team-room.ts`: both functions leave out agents for which `joinsRooms` is false. An agent list that is empty **after** that filter behaves like today's empty list: nothing changes.
2. `http/rooms.ts`, `validateAgents`: refuse with `DIRECT_ONLY` after the check for unknown agents. This covers `POST /api/rooms`, `POST /api/team-rooms` and `PATCH /api/rooms/:id`. Direct chats are made by `GET /api/rooms` and don't pass here.
3. `domain/routing-dispatch.ts` (421 lines, add at most 15):
   - the pick of the next turn skips an agent for which `this.port.engines.hasPlace(agent_id)` is false. The turn stays `pending`, isn't added to `attempted`, isn't an error and isn't logged. It is looked at again on the next `message.completed` and on the 10 s timer.
   - A Score turn at the head of the list never blocks a Hermes or Codex turn behind it.
   - no capability is made, and `xtc_hash` stays NULL, when `joinsRooms` is false.
4. `domain/exchanges/context.ts`: `jobRunInput(sqlite, turn, { coding, actions = true })`. With `actions: false` the preamble has neither `howToAct` nor `subagentRule` nor the capability's placeholder; the rest (job, role, messages, instruction) stays. The dispatcher passes
   `actions: joinsRooms(...)`. The default keeps today's callers and `exchanges-actions.test.ts` as they are.
5. `http/chat-models.ts`, `choose`: for an agent whose engine has `ownProviders`, take the name as given with its provider. When `providerRef` (task 1) doesn't know the provider: `400 bad_request`, "Choose one of your providers." Without a provider: null, and the engine
   uses the profile's. No alias and no Hermes list is asked. `Try another` stores the same two fields on the turn and needs no change: show it with a test.
6. `domain/orchestration/supported-agents.ts`, `assertOrchestrationWorkers`: the lead needs `lead`, a worker needs `worker`, by the `engine` on the agent (`ENGINE_CAPABILITIES`). Codex keeps today's sentence. For Score: "`builder` can't lead a job yet." and "`builder` can't take job steps yet.",
   `422 unsupported_agent`. `assertHermesOnly` has no caller in `src` or `test`: remove it, with the search as proof.
7. `domain/workflows/agents.ts`, `validateWorkflowAgents`: a node whose agent's engine lacks `worker` gets the issue `coding_agent_unsupported` with "`builder` works in its Direct chat only for now, so it can't take workflow steps." The code's name is old; a new code would be a contract change.
   `TeamMember` gains `engine`. The callers in `executor-workflow-preflight.ts` and `executor-preflight.ts` narrow the type to `id | served | runtime`: widen it there, types only.
8. Look, and report without changing: tasks and routines (the guard already refuses an agent that isn't Hermes's), `mcp/access.ts`, `http/agent-context.ts` (asks Hermes's list for the window of a model with the same name), summaries of a Direct chat
   (`requestSummary` runs through the room's lead: it works for a Score agent, and it costs a call).

## Tests
- `room-agents` and the team room: random teams of all three engines, random order of `ensureTeamRoom`, `syncTeamRoomMembers`, adding and removing: the everyone room holds exactly the agents that may join; its lead is never one that may not.
- **Property over every way in:** make a room, make a team, change members, set a lead, start a job, save a workflow, start a workflow, a schedule's run, an @mention in a room the agent isn't in. With a Score agent named, each refuses in the words above or leaves it
  out, and `startRun` of a recording `ScoreEngine` is never called with a room other than its Direct chat. (The mention is refused by the engine of task 5; here the stub refuses the same way, and the reply shows the sentence.)
- Dispatcher with a `ScoreEngine` stub of 8 places: 9 turns, the ninth stays pending with no error logged, a Hermes turn after it starts at once, the ninth starts when a place is free; also after a restart.
- `jobRunInput` with `actions: false`: none of `score_`, `score-action`, the placeholder or the subagent rule appears; with the default, byte for byte as before (a snapshot of today's text for Hermes and Codex, taken before the change).
- A Direct turn of a Score agent has `xtc_hash` NULL and no `render`.
- Chat model: a provider that exists, one that is removed, none; Hermes and Codex answers unchanged; the Hermes list is not asked.
- `routing-dispatch.test.ts`, `team-rooms*.test.ts`, `exchanges-*.test.ts`, `coding-workers*`, `worker-policy.test.ts` and `chat-models.test.ts` pass unchanged.

## Invariants
Rows R2.1 and R2.3 become COUNTEREXAMPLE (FIXED) with these tests. `R2-9a`: a turn that waits for a place never blocks another engine's turn (PROPERTY-TESTED). `R2-9b`: an engine without `rooms` gets no capability and no instruction to act (PROPERTY-TESTED).

## Bugs that could come back
A guard refusal retried forever (the comment on outside sessions in `routing-dispatch.ts`); exchange actions stored or routed from the wrong text (`exchange-actions-redaction.fixed-bugs-5.test.ts`); an agent leaving a room while it leads (`retire-agent-rooms.fixed-bugs-5.test.ts`).

## Out of scope
Rooms, leading and hand-offs for Score agents (R3), what screens draw (RT.R1c, task 13), the engine's own refusal (task 5).

**Done when** no route and no background job can give a Score agent work outside its Direct chat, and nothing changed for the other two engines.

## Rules (all RT.R2 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency.
Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never
`fc.configureGlobal`. No network and no real key; never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`,
`codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push. Don't edit the contract, `docs/API-CONTRACT.md`,
`docs/ARCHITECTURE.md`, a file of task 1 or 2, or a file another task owns: stop and say what is missing. Don't edit `docs/CODEMAP.md` or the two ledgers: put the exact
lines (map, invariants, bugs) in the report and the lead adds them in the same change. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.

