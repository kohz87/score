# RT.R2-12 - Join: a Score agent answers in fake mode

Read `RT.R2-0-overview.md` first. **Written by the lead. Review: full**, for tasks 3 to 10 and this one together, after the fixes. Starts when 3-10 are merged; task 11 can be merged before or after. Paths are under `apps/server/src/`.
**Goal:** the parts are wired at start, in the right order, in fake and live mode, and one e2e spec shows the whole way without a screen of its own.

## Part A: new files

**1. `start-server-score.ts`** (keeps `start-server.ts` under 450 lines)
```ts
export interface ScoreParts { engine: ScoreEngine; keys: ProviderKeys; provider: ProviderFor; priceJob: PriceJob | undefined }
export function buildScoreParts(deps: {
  config: Config; db: ScoreDb; ingest: Ingest; environment: EnvironmentKeys
  frozen(): string | null; onError(error: unknown): void
}): ScoreParts
```
It joins `providerKeys` (with the sealer of `config.home`, opened when first needed), `createProviderFor`, `createScoreEngine` with `runTurn`, `createPriceCall` and `windowOf`, and `scoreAgentDetails`. **Fake mode builds `FakeProvider` with `scriptFor` for every provider, no price job, and never `createProvider`** (13 #23).
All stored and environment keys are described once here, so the redactor knows them before the first request, event or log line of an agent. A `sealing.key` that can't be read must not stop the start: `keyProblem` says it.

**2. `e2e/score-agent.spec.ts`** and `apps/server/test/score/join.test.ts` (below).

## Part B: edits
1. `start-server.ts`, in this order:
   - `takeEnvironmentKeys(process.env)` is the **first statement** of `startServer`, before any process can be started;
   - after the coding runtime's `recover()`: `buildScoreParts`, then `await engine.recover()`, then `enginePort({ port, db, coding, score })`. So nothing is admitted before both recoveries are done;
   - `lifecycle.score = engine`; the parts go to `buildApp` and `startBackgroundServices`.
2. `start-server-lifecycle.ts`: `score.close()` after the orchestrator and before the outbox and ingest; the price job's `stop()` with the timers. A price check that is running is tracked, so the database closes after it.
3. `start-server-background.ts`: `priceJob?.start()`, live mode only; `loadBundled()` before it.
4. `app-options.ts`, `app.ts`, `app-routes-data.ts`, `app-routes-system.ts`: register the routes of tasks 6, 8 and 10. `buildApp` without the parts (most tests) registers none of them and behaves as today. The key readers get `codexConfined` from task 11, or `false`.
5. `docs/CODEMAP.md` and the ledgers: every line the reports of 3-10 carry, numbered once. `docs/SETUP.md`: `SCORE_KEY_<ID>` with its `_ORIGIN`, what the installed service does with them and with `SCORE_V2_ACCEPT_HOME` (the switch itself is described since task 1). The backup text says that a copy of the home opens every key.
6. `scripts/server-invariants-static.mjs` or a test beside it: `keyFor` has one caller; `runtimes/score/` imports nothing from `runtimes/coding/` or `hermes/` (`scripts/engine-boundary.mjs` covers the second).

## Tests
**`join.test.ts`** (real parts, `FakeProvider`, a temporary home):
- A turn from `POST` of a message to the finished reply: text, tokens, cost kind and amount in the run, one `model_calls` row, two transcript entries, Reports with the amount. The next turn's request holds the first turn and not twice.
- **13 #15, whole way:** random keys from both sources, planted at start and **before any use**: every route of the contract that answers a GET, the event stream, the log, the transcript, the prompts the provider got, `buildChildEnv` and the Hermes command's variables are searched.
  Only the `Authorization`-like header of the fake `fetch` in a second run with real adapters may hold the key.
- **13 #29 and #5, whole way:** stop the server at random points of a turn and start it again on the same home: nothing stays open, the shown text is kept, no call is made twice for one turn.
- Each `scriptFor` word: slow and Stop, cut before and after text, rate limit then a good reply, rate limit until the fallback, no usage (cost unknown, never $0).
- A job's spend cap: at the cap, over it, an unknown cost, an accepted one.
- A start with a foreign home, a damaged `sealing.key`, a provider without a key, and no providers at all: the server starts (the foreign home excepted), and Hermes and Codex agents work.
- `close()` during a turn, during a price check and during recovery ends within the time today's shutdown tests allow.
- 13 #23: a whole session in fake mode with the throwing `fetch` and a throwing `node:net` connect.

**`score-agent.spec.ts`** (fake mode, in a home of its own as the attempts project does, so that no shared count or screenshot changes): make a provider and an agent **through the API**, open its Direct chat, send, read the answer arriving, Stop one, reload, send again; the agent isn't in the everyone room; a rate
limit shows its sentence. The page is today's page: no new screen, no screenshot.

**Then, by the lead:** the full check (all e2e and `pnpm check`) with the machine to itself. Existing tests fail only for a stated reason. Measure and report: first text and whole turn with the fake provider against a Codex turn with the fake CLI, server start with 0 and 5 providers, lines added and removed over R2.

## After the merge, with the owner (not a coder's work)
1. The guard file covers `sealing.key`. 2. The owner stores one key through the API or, after task 13, the screen. **No agent and no log sees it.** 3. The recording script makes the first real fixtures; the adapters' suite runs on them; `VERIFIED` fields and the names in the price list are corrected. 4. The bundled price
list is made. 5. The live check: a Direct chat with text, tokens and cost compared with the provider's own page, Stop, a restart in the middle, a wrong key, a wrong model. 6. The Codex checks of task 11. What each showed goes to `docs/TASKLOG.md`, and "(unverified)" in the design is changed.

## Invariants
13 #5, #15, #23 and #29 get their whole-way tests as evidence. `R2-12a`: nothing is admitted before every recovery has ended (PROPERTY-TESTED). `R2-12b`: environment keys are gone from `process.env` before the first child process starts (PROVEN (static check) by the order in `startServer`, and a test that records the variables of
every process started).

## Bugs that could come back
One engine's agents or runs treated as another's (`docs/bugs/v2.md` rows 31-40); an interrupted run left open at restart (`fixed-bugs-2` #61); a shutdown that closes the database under a running job (`db-startup-shutdown-drains.test.ts`); capability or token text in the log (`logs.fixed-bugs-1.test.ts`).

## Out of scope
Screens, real keys and network in any test, rooms, tools, the move from 3.x.

**Done when** the spec is green, the full check is green, and a restart at any point of a turn leaves the chat readable and the books right.

## Rules (all RT.R2 briefs)
As in `RT.R2-1-foundation.md`, "Rules".
