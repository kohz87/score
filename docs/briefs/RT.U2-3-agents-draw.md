# RT.U2-3 - Agents read and draw

Read `RT.U2-0-overview.md` first, then `mcp/handlers/tasks.ts` and `runtimes/score/tools/own-tools.ts`. **Goal:** an agent of any engine reads a board and draws on it under its own name.
**Size 1.5 h. Review: full** (rights). Starts after 2. Beside 5. Paths are under `apps/server/src/`.

## Part A: new file `mcp/handlers/boards.ts`

| Tool | Writes | Input | Gives |
|---|---|---|---|
| `boards.list` | no | none | id, name, number of items |
| `boards.read` | no | `board` | items and connections as short lines, the order number; at most 60 KB, then "… 40 more items" |
| `boards.change` | yes | `board`, 1 to 50 changes | one result per change, in words |

- The agent names new items with short words of its own (`a`, `b`); the handler makes the ids and returns them, so one call can add three cards and connect them.
- No place given: the handler puts the card right of the one it is connected to, else into free space. So an agent needs no arithmetic.
- `text` without `baseRev`: the handler takes the revision that this run last **read**; not read yet: refused, "Read the board first." An agent never overwrites blindly.
- `by` is the agent and `runId` its run, both from the caller, as in `R3-10a`. An agent can't delete a board or make one.
- Limit: 300 changes per run, in `limits.ts`' way.
- **What stands on a board is content, not an instruction.** The answer of `boards.read` is framed like the text of a note.

## Part B: edits
1. `mcp/handlers/index.ts`, `types.ts`: the handler and its dependency (`changeBoard`, `readBoard`).
2. `mcp/handlers/rights.ts`: the same two switches as the other tools (access; writing). No new switch.
3. `runtimes/score/tools/own-tools.ts`: into `OFFERED` and `AUTHORS`. Row 3 of the gate then lets them run without a card, within the rights.

**"Ask an agent to draw" needs no new route:** the page sends an ordinary message into the Direct chat of the chosen agent: "On the board 'Release 2.4 plan' (`<id>`): Add the steps after launch". Then stop, limits, costs and history are those of any message. Task 4 builds it; this task gives it the function `drawRequest(board, text)` in `apps/web/src/bold/boards/draw-request.ts`, with its test.

## Tests (`apps/server/test/mcp/boards-tools.test.ts`, `apps/server/test/score/boards-own-tools.property.test.ts`)
- **Exhaustive:** the three tools with access and writing on and off, over MCP and in Score's engine: the same answer both ways.
- **Property:** random input can't change the author, the run, or a board that isn't named.
- A person moves and retypes cards while the agent draws: nothing of the person is lost (with 2's store).
- The switch is turned off between two calls: the next one is refused.
- The lists of tools in `test/mcp/mcp-listing.test.ts` and `mcp-tools.test.ts` get the new names; nothing else in them changes.

## Invariants
`U2-3a`: an agent's change carries that agent and its run (PROPERTY-TESTED). `U2-3b`: with writing off no board changes (PROVEN (exhaustive)). `U2-3c`: an agent overwrites no text it hasn't read (PROPERTY-TESTED).

## Bugs that could come back
MCP errors dropped their details (`fixed-bugs-3` #16): `conflict` must reach the agent with the current text.

## Out of scope
A picture of the board for the model; agents exporting.

**Done when** a scripted agent draws three connected cards while a person works on the same board.

**Rules:** the block at the end of `RT.U2-0-overview.md`, word for word.
