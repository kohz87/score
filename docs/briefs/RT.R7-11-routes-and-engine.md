# RT.R7-11 - Routes, callers and the engine `hermes`

Read `RT.R7-0-overview.md` first, then the reports of 8, 9 and 10. **Goal:** nothing outside `hermes/` imports `hermes/`, and `hermes` is no engine any more, only a word in old records.
**Size 2 h. Review: full** (removal; rules could go with it). Starts after 9 and 10. The lead changes the contract first, in the same branch. Paths are under `apps/server/src/`.

## Step 1: audit
From a search, the files outside `hermes/` that import it (35 on 2026-12-23): 12 at the top (`app*.ts`, `start-server*.ts`, `system-status.ts`), `engines/{guard,hermes-engine,registry}.ts`, `workspace/root-policy.ts`, 9 in `domain/`, 10 in `http/`. For each: what it takes, and one of _goes_, _moves_, _is replaced by_. Reported before step 2.

## Step 2: what goes, what moves
| What | Then |
|---|---|
| `http/hermes-update.ts`, Hermes' parts of `http/{settings,profiles,agent-tabs,agents,rules}.ts`, `domain/profiles*.ts`, `profile-imports.ts`, `outside-sessions.ts`, the Hermes half of `domain/approval-outbox.ts` | go, where nothing of Score or Codex uses them. Shared parts stay under the same name |
| `domain/hermes-copy/`, its routes, `hermes-left` | go. The tables `hermes_copies` and `hermes_left` and `imported_from` stay: old chats take the name of a left agent from there |
| The bridge's routes and its token (`registerBridgeRoutes`, `loadBridgeBootstrap`, `RewindBroker`, `getBridgeStatus`) | go; the address answers 404 like any other. An old plugin that still sends must not fill the log: at most one line an hour |
| `createRoutine`, `createTask` and the other members nobody calls (8's list) | go from `engines/port.ts` |
| Zod schemas and helpers with neutral meaning (`AgentFileNameSchema`, `matchesTask`, `EtagSchema`, `assertFileContent`, `MCP_SERVER_NAME`) | move to where they are used, or to the contract |
| `workspace/root-policy.ts`: "no workspace in Hermes' folder" | **stays**, with a constant of its own: `~/.hermes` and the old `SCORE_HERMES_HOME`, if it is set |
| `runtimes/coding/env.ts`: `HERMES_` variables don't reach Codex | **stays** |
| `config.ts`: `hermesHome`, `hermesUrl`, the install address of the plugin | go; `SCORE_HERMES_HOME` is only read by the rule above. A set variable that is ignored is named once at the start |

## Step 3: the engine
- Contract (lead): `EngineSchema` = `score | codex`; `ENGINE_CAPABILITIES` loses its row; `RuntimeSchema` keeps `hermes`. `hermesStatus` becomes `status` (R5-1 left it for now): the server sends both names for one version, the web reads the new one.
- `engineOf`: no row now means "no such agent", not Hermes. **This is the most dangerous line of R7**: go through each caller with 1's exhaustive table. A `hermes` row or an old id without a row is an agent that is gone: its chats can be read, a turn is refused: "This agent was in Hermes and wasn't moved to Score."
- `engines/hermes-engine.ts` goes; `guard.ts` keeps what protects Score's and Codex's ids from each other; `registry.ts` builds two engines. `absent-engine.ts` answers for old runs: Stop of one that hung says that it is over.
- **Work left open at the first start** on this version: a run, a card or a delivery with `runtime = 'hermes'` that never ended is ended once, "Hermes is no longer connected.", through the recovery that exists. The gate says there is none; the code doesn't trust it.
- `domain/key-readers.ts`: `CAN_READ` loses `hermes`; 13 #17 stays open for Codex.
- `apps/server/src/engines/labels.ts`: `hermes` keeps its name, for records.

## Tests
- Group E of 9: `hermes` is now an old record in them. Every property that said "goes to Hermes' port" says "is refused, and nothing is called".
- **Exhaustive:** 1's table of rows against the engine, with the new meaning; each caller of `engineOf` with "no such agent".
- **Property:** a random old database (runs, cards, tasks, jobs, rooms of Hermes agents, all states): the server starts; every list and page route answers; nothing is lost; open work is ended once, also after a second start.
- Static: `scripts/engine-boundary.mjs`: importers of `hermes/` outside it: none. The route list against the contract. The web's list of routes from 10.
- The forbidden folder: a workspace, a link and a parent folder of `~/.hermes`: refused, as before.
- Report: lines removed per folder, start time before and after, routes removed.

## Invariants
`R7-11a`: an id without a row is no agent, everywhere (PROVEN (exhaustive) with the types). `R7-11b`: an old record can be read and never started (PROPERTY-TESTED). `R7-11c`: Hermes' folder can't be a workspace (PROPERTY-TESTED; its existing row keeps its test). Rows about the bridge in `docs/invariants/server-contract.md` get "removed with RT.R7" and their proof; none is deleted without a word.

## Bugs that could come back
"Not Hermes means a coding CLI" (design 2.1's table): now the other way round, wherever a missing value meant Hermes; a dispatcher that asks for ever (`docs/bugs/v2.md` row 32); a value that stops a whole list (row 31).

## Out of scope
Deleting `hermes/` (12), dropping tables (RT.E2), the web but for `status`.

**Done when** `hermes/` has no importer and a random old database starts and reads well.

**Rules:** the block at the end of `RT.R7-0-overview.md`, word for word.
