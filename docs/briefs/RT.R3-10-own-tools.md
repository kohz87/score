# RT.R3-10 - Score's own tools, called inside the server

Read `RT.R3-0-overview.md` first, then RT-runtime 7.5 and 3.4 (questions). **Goal:** a Score agent uses rooms, knowledge, orchestration and "ask the person" through the same handlers as MCP, with agent, run and job fixed by the engine.
**Review: full** (rights). **Part A, a pure move, can start now**, beside 2-6. Part B after 1 and R2-9. Paths are under `apps/server/src/`.

## Part A, a change of its own: split `mcp/tools.ts` (406 lines)
Today `createMcpServer(agentId, deps, begin)` holds the handlers as closures. Move them, unchanged, into `mcp/handlers/`:
```ts
export interface OwnTool<A = unknown> {
  name: string; writes: boolean; description: string; input: z.ZodRawShape
  run(caller: Caller, args: A, deps: HandlerDeps): Promise<unknown> | unknown
}
export interface Caller { agentId: string; via: 'mcp' }   // part B adds 'engine'
```
`handlers/rooms.ts`, `handlers/tasks.ts`, `handlers/orchestration.ts`, `handlers/knowledge.ts`, and `handlers/index.ts` with the list. `mcp/tools.ts` keeps the server, `guarded` (switches, limits, audit, error texts) and registers the list. No name, description, schema, limit, order, error text or log line changes.
**Proof:** a line comparison that shows only moves; a test that takes the server's tool listing as JSON before and after (write it first, commit its snapshot from the old code) and finds it equal byte for byte; all MCP tests unchanged. First audit (AGENTS.md): is anything in the file unused? List it with proof.

## Part B: the in-process caller

**1. `runtimes/score/tools/own-tools.ts`**: a `ToolRunner` for `{ tool: 'own' }`. First line `take(allowed)`.
```ts
export interface OwnCaller { agentId: string; runId: string; jobId: string; roomId: string; turnId: string } // from the engine
// runId and agentId are on `Allowed`; room, job and turn come from the run's row
export function ownToolSpecs(sqlite, caller): ToolSpec[]
export function ownRight(sqlite, caller, name): 'allowed' | 'not_allowed' | null // for the gate's facts
```
- The caller comes from the run's own row, never from arguments. Fields that name an agent, a capability, a command id or a job **aren't in the schema the model sees**; an argument with such a name is refused as unknown.
- Rights: the same per-agent switches as MCP (`mcp/access.ts`: `enabled`, `writesEnabled`), read at the gate **and** in the handler's own writing transaction. They are about the agent, not about the way in; a Score agent needs no token and no remote mode for them. Default off, as today (owner question 6). The limits for posts (`reservePost`) are shared: an agent can't post twice as much by having two ways.
- `Caller.via` gains `'engine'`: a post is stored as the agent's message with `via: 'score'` if the contract has such a value, else without a tag; report it, don't add a value.

| Tools | In R3 |
|---|---|
| `rooms.list`, `rooms.post` | yes; not into the chat the turn is answering in: "Your reply already goes to this chat." |
| `knowledge.search`, `read`, `write` | yes, with the same path rules and limits |
| `orch.*` | only in a lead's turn (task 11 gives capability and command id) |
| `tasks.*` | no: they write to Hermes until R5; not listed, and a call is an unknown tool |

- A result is JSON text through `toolText`. `HttpError` messages reach the model as they do over MCP; anything else is "The tool failed."
- Text from rooms and knowledge is other people's: it is returned inside a field named `content`, with the author.

**2. `runtimes/score/tools/ask-person.ts`**: the tool `ask_person { question, options? }`, which uses the **question** table and card (`domain/questions.ts`), never an approval.
- `requestRunQuestion`, then wait: place given back and working time stopped, as for a card (9's `waiting`). `answerQuestion` of the engine answers `applied` only while this question waits here, else `not_pending`; the answer is read from the row, after its commit. Question 1 to 2,000 characters, up to 4 options of 200.
- One open question per run. After 1 hour: "Nobody answered. Go on without it or stop." Stop and restart close it (`closeRunQuestions`).
- **An answer is never an approval.** "yes, delete it" as an answer changes nothing at the gate: a dangerous command still gets its card. The tool's description says so to the model, a test shows it.

## Tests
- Part A: above.
- `apps/server/test/score/own-tools*.test.ts`. **Property:** random calls through MCP and through the engine by the same agent on two equal databases: same answers, same rows, apart from ids, times and `via`.
- **Property:** random arguments with extra fields (`agentId`, `capability`, `jobId`, `as`): the effect is always the caller's own or none.
- Each switch turned off between the gate and the writing transaction: nothing is written. An agent removed or a room archived in between, too.
- Another agent's room: "Couldn't find that room.", the same for an unknown one.
- The question: answered twice, answered after Stop, after the hour, at the same moment as a restart; an answer full of approval words starts no tool.
- The Hermes and Codex use of MCP: all existing tests unchanged.

## Invariants
`R3-10a`: a tool's agent, run and job come from the run's row, never from the model (PROPERTY-TESTED). `R3-10b`: both ways in share one handler, one set of rights and one set of limits (PROVEN (static check): one list; PROPERTY-TESTED for the effect). `R3-10c`: an answer to a question never lets a tool run (PROPERTY-TESTED).

## Bugs that could come back
A message accepted while a room is being rewound (`fixed-bugs-2` #9, #48; the checks in the writing transaction); a question left open when its run ends, or stranded by a late answer (`fixed-bugs-5`, the second table, #3, #4); an answer that doesn't match its options, or is too long (same table, #1, #2).

## Out of scope
Hand-offs and leading (11), tasks (R5), memory and skills (R4), changing any MCP tool.

**Done when** part A is a proven move and the two ways in give the same result.

**Rules:** the block at the end of `RT.R3-0-overview.md`, word for word.
