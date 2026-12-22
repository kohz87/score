# RT.R2-5 - The Score engine: places, admission, transcript, stop, recovery

Read `RT.R2-0-overview.md` first, then RT-runtime 3, 6.1, 6.3, 8. **Goal:** the `ScoreEngine` of task 1: it admits a turn, gives the loop a store on the database, ends runs and repairs them after a restart.
**Review: full** (money, keys in transcripts, recovery). Starts after task 2. Beside 3, 4, 6, 10: `runTurn` and `PriceCall` are handed in. Paths are under `apps/server/src/`.

## Part A: new files (Haiku), in `runtimes/score/`

**1. `places.ts`**: `new Places(8)`: `free()`, `take(runId): boolean`, `give(runId)` (twice is harmless).

**2. `engine.ts`**: `createScoreEngine(deps): ScoreEngine`
```ts
interface ScoreEngineDeps {
  db: ScoreDb; ingest: Ingest; clock: Clock; runTurn: RunTurn; provider: ProviderFor; priceCall: PriceCall
  windowOf(target: { providerId: string; model: string }): number | null
  agents(): Promise<AgentDetail[]>; frozen(): string | null; onError(error: unknown): void
}
```
`startRun`, in this order:
1. `score_turn_id` already has a run: answer its id, start nothing (13 #5).
2. Refusals, 422 with `details.notice`: work is held (`frozen()`); the agent is removed or not ready (`assertAgentAdmits`); the room is not this agent's own Direct chat (`role = 'direct'` and
   `lead_agent_id`): `unsupported_agent`, "Score agents work in their Direct chat only for now."
3. No free place: `429 no_place`. The dispatcher asks `hasPlace` first (task 9); this is the second line.
4. One `ingest.submit`: run `sr_<uuid>`, runtime `score`, origin `score`, status **`running`** (never `queued`: `jobLimitFor` takes every state but `running` for an ended run of unknown cost, row R2.2); the session row
   (upsert), the user entry, `attachRunMessage`. If the reply was cancelled meanwhile, the run ends `cancelled`.
5. Answer the id, then run the turn in the background. A model on the request wins over the profile's; without a provider beside it, the profile's provider.

`stopRun`: abort; the run ends `cancelled`; it answers as `StopOutcome` says, for a run that already ended too. `rewindSession`: `skipped`, `no_session`. `sessionContext`: null. No `compactSession`. Decisions and answers:
`not_pending`. `close()`: takes no new turn, aborts all, waits until their ends are stored (`interrupted`).

**3. `transcript.ts`**: `upsertSession`, `addEntry`, `liveEntries`, `deleteScoreRowsOfRoom`, `deleteScoreRowsOfRun`. Every text goes through `redactKeys` **before** it is stored and before any cut; the chat keeps its own
redaction. `parts` is `[{ kind: 'text', text }]`. `seq` is the highest plus one, in the same transaction. `liveEntries` leaves out a turn without an assistant entry (design 8.1: the next input repeats it).

**4. `turn-store.ts`**: the `TurnStore` of task 2 on the database.
- `beginCall` commits the `started` row, `n` counted per run, purpose `turn`. `endCall` and `commitStep` change only a row that is still `started`.
- `commitStep`, one transaction: the assistant entry (when there is text), outcome `ok`, tokens, `priceCall`'s answer, run totals.
- `show`: `appendRunMessage` through `ingest`, identity `score:<runId>:<n>`, pieces joined for at most 100 ms. `think`: `run_thinking`, `redactBounded` 4096.
- `spend()`: no cap on the job: `ok`. Else the cost of the job's other ended runs plus this run's own: at or over the cap is `over`; an ended run of unknown cost, ended after `cost_unknown_accepted_at`, is `unknown`. The
  running turn is not added as an estimate.

**5. `run-totals.ts`**, pure, over the run's call rows (design 6.1): `rejected` rows are left out; any `unknown` makes the run `unknown` with a NULL amount; else `estimated` if any is; else `reported`; no other row:
`estimated`, 0. Tokens are the sum over the rows that count, NULL when any of them has none. Written after each call.

**6. `finish.ts`**: ends a run once, through `runLifecycle`. The text shown so far is saved as the assistant entry when `commitStep` didn't do it (stop, cut, restart). The place is given back **before** the end is submitted,
because the dispatcher wakes on `message.completed`. A failed reply ends with `sentenceOf(code)`. When turns were left out, a line of its own: "The 12 oldest turns were left out: this chat is longer than the model can
read." These lines are in the chat only, never in the transcript.

**7. `recovery.ts`**: `recover()`, before anything is admitted, for `runs.runtime = 'score'` only. Open runs end `interrupted`, with the shown text saved. Then **every** `started` row, also of a run that has ended
(`reset-history` ends runs itself), becomes `failed` with unknown cost, and so does its run's cost. Running it twice changes nothing.

## Part B: edits (Sonnet)
1. `domain/message-runs-complete.ts`: `completeRunMessage` takes an optional `notice`, used instead of `failureNotice` (which puts "This run failed: " in front). Other callers and their texts don't change.
2. `domain/room-delete.ts`: `deleteScoreRowsOfRoom` before `job_sessions` and `jobs`. `domain/orchestration/prune.ts`: `deleteScoreRowsOfRun` before `DELETE FROM runs`; a session without entries goes too. `model_calls`
   stay in both (design 8.3).

## Tests (`apps/server/test/score/engine*.test.ts`)
With a stub `runTurn`; where order matters, a ten-line loop over `FakeProvider`. Tests with the real loop are task 12's.
- 13 #5: 9 turns and 8 places, one waits; the same turn sent twice, also at once, gives one run; the ninth survives a restart.
- **Property (13 #6, #29):** drop the engine and keep the database before, during and after each store call, then recover: no run stays open, no `started` row is left, a finished run never changes, the shown text is in
  the transcript once.
- **Property (13 #19):** random call rows: the totals agree with a slow model written in the test; an unknown run never has an amount.
- **Property (13 #15, transcript part):** random keys, registered and by shape, in input and reply, cut over chunks: none in `score_entries`, `messages`, `run_thinking`, the events or `runs.error`.
- Recovery with one open run per runtime: only the Score one is touched. After `reset-history`, a leftover `started` row is repaired.
- 13 #33: a session and entries of a finished run: deleting the room and pruning an old orchestration both work, and `model_calls` stay. (R2 itself reaches neither: a Direct chat can't be deleted.)
- Stop before the first text, in the middle, after the end, and at the same moment as `finish`. A loop that rejects: the run ends `failed`, the place comes back.

## Invariants
13 #5 (PROVEN (database)); #6, #19 (run totals), #29, #33 (PROPERTY-TESTED). `R2-5a`: a place is given back exactly once per run, however it ends (PROPERTY-TESTED). `R2-5b`: a Score run belongs to the Direct chat of its own
agent (PROPERTY-TESTED).

## Bugs that could come back
Recovery taking another engine's runs (`docs/bugs/v2.md` row 34); a success closed wrongly at restart (`fixed-bugs-3` #55); a cut before redaction (`fixed-bugs-2` #91); a resumed token leaked (`fixed-bugs-1` #56).

## Out of scope
The loop, prices, wiring, tools, approvals, rewind, compaction.

**Done when** a turn with the fake provider ends in the chat with text, tokens and cost, and a restart at any moment leaves nothing open.

## Rules (all RT.R2 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency.
Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never
`fc.configureGlobal`. No network and no real key; never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`,
`codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push. Don't edit the contract, `docs/API-CONTRACT.md`,
`docs/ARCHITECTURE.md`, a file of task 1 or 2, or a file another task owns: stop and say what is missing. Don't edit `docs/CODEMAP.md` or the two ledgers: put the exact
lines (map, invariants, bugs) in the report and the lead adds them in the same change. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.
