# RT.R2-6 - Prices and the cost of a call

Read `RT.R2-0-overview.md` first, then RT-runtime 6.1 and 6.2. **Goal:** the price list, the daily job, prices the person enters, and one pure function that says what a model call cost.
**Review: full** (money, network). Starts after task 2. Beside 3, 4, 5, 10. Paths are under `apps/server/src/`.

## Part A: new files (Haiku). There is no part B

**1. `domain/prices/parse.ts`**, pure: `parsePriceList(text: string): { ok: true; rows: PriceRow[]; skipped: number } | { ok: false; reason: string }`
```ts
export interface PriceRow {
  provider: string; model: string; inputUsd: number; outputUsd: number        // USD per million tokens
  cacheReadUsd: number | null; cacheWriteUsd: number | null
  tierAboveTokens: number | null; contextTokens: number | null
}
```
zod at the edge. The list is an object of providers, each with `models`, each with `cost` and `limit`; **these field names are (unverified) here**, because no network was allowed. A model without a cost, or with a price that is negative, not finite or
over 100,000, is skipped and counted. More than 5% skipped for a bad **value** (not for a missing cost): the whole list is refused, "The price list has values Score can't read." A price for longer requests becomes `tierAboveTokens` (the price itself is
not kept: design 6.1 makes such a call unknown).

**2. `domain/prices/accept.ts`**, pure: `acceptPrices(previous: PriceRow[] | null, next: PriceRow[]): { ok: true; rows: (PriceRow & { held: boolean })[] } | { ok: false; reason: string }`
- More than 20% of the models known before are missing: refused, "The new price list lacks N of M models Score knew."
- An input, output or cache price that moved **more than** 10 times up or down, or went from above 0 to 0: that model keeps its whole old row, `held: true`. The rest is used. Exactly 10 times is accepted. A price that was null, or a new model, is never odd.
- `previous` holds the prices in use, held ones included, so an odd price stays held until it is normal again.

**3. `domain/prices/store.ts`**: the only SQL on `price_versions` and `model_prices`.
- `saveList(source, text, rows, at)`: one transaction, never an update of an old version. A refused list is a version with `state = 'rejected'` and a reason, and no rows. A list with the hash of the newest accepted one adds nothing but a new time in `meta` (`prices.checkedAt`).
- `savePersonPrice(providerId, body, at)`: a version with source `person` and one row; `sha256` of the canonical body.
- `personPrices(providerId): PersonPriceRequest[]`: the newest `person` row of each model of this provider **id**, sorted by model.
- `currentPrice(providerId, listName, model): { row; version } | null`: the newest `person` row for this provider **id** and model; else the row for the list's name in the newest accepted `models.dev` or `bundled` version. An accepted version without the
  model gives null, not an older version's row.
- `priceStatus(now): PriceStatus`. `stale` after 7 days without an accepted list. `held` counts the newest list's held rows.
- `windowOf(provider, model): number | null`, from `contextTokens` of the list, for task 5.

**4. `domain/prices/cost.ts`**, pure: `costOfCall(input): CallCost`
```ts
input = { usage: Usage | null; pricing: 'list' | 'person' | 'free' | 'none'; price: { row: PriceRow; version: number } | null }
```
In this order (design 6.1):
1. `usage.reportedUsd` is a finite number of 0 or more: `reported`.
2. `pricing = 'free'`: `estimated`, 0, no version, also without usage.
3. No usage, no price, or `pricing = 'none'`: `unknown`. `pricing = 'person'` uses only a person's row.
4. Input tokens above `tierAboveTokens`: `unknown`.
5. A token type was used (cached, written) and its price is null: `unknown`. Never the input price instead.
6. `estimated`, with the version: (input - cached - written) x input + cached x read + written x write + output x output, divided by a million. Reasoning is part of output and is not added again. Cached plus written above input: `unknown`.

No rounding here. `createPriceCall(db): PriceCall` reads the provider (`providerRef` of task 1) and the price and calls it; a removed provider still gets its price.

**5. `domain/prices/job.ts`**: `createPriceJob({ db, clock, random, fetch, onError })` with `start()`, `checkNow()`, `stop()`.
- `guardedFetch` with the origin of models.dev, 20 MB, 10 s; headers: `User-Agent: Score`, nothing else about this installation.
- At `start` when the last check is older than 24 h; then daily at a random minute; after a failure 1 h, 6 h, then the next day. One check at a time: a second `checkNow` waits for the running one and gets its answer. Off when `meta` `prices.updateDaily` is `false`
  (default on); `checkNow` works also then. Timers are `unref`ed; `stop` aborts a request.
- **Fake mode never makes the job** (13 #23): task 12 does not create it there, and `checkNow` without a job answers `409 unsupported`, "Prices aren't checked in fake mode."
- `loadBundled()`: reads `apps/server/data/prices-bundled.json` when it exists, is newer by its own date than the newest version, and passes `acceptPrices`. **This task adds no such file:** the owner or lead makes it from a real download later. Missing is normal.

**6. `http/prices.ts`**: `registerPriceRoutes(app, { db, job, clock })`

| Route | Does |
|---|---|
| `GET /api/settings/prices` | `PriceStatus` |
| `PUT /api/settings/prices` | `{ updateDaily }` (pattern: `http/currency.ts`) |
| `POST /api/settings/prices/check` | `checkNow()`, answers the new status; a failed check is a 200 with `lastProblem` |
| `GET /api/model-providers/:id/prices` | `{ items: personPrices(id) }` (`PersonPricesResponse`), whatever its `pricing` is; 404 for an unknown provider |
| `PUT /api/model-providers/:id/prices` | `PersonPriceRequest`; 404 for an unknown provider; answers 204 |

Writes need `humanGuard` and `requestIdempotency`. `lastProblem` is one of Score's own sentences: the two above, "The price list couldn't be reached.", "The price list is too large.", never the other side's text.

## Tests (`apps/server/test/prices/`)
All lists are made up. `fetch` is injected. Route tests call `registerPriceRoutes` themselves on the app that `buildApp` returns, before the first `inject` (as `app.test.ts` does with its own routes): task 12 wires the real one.
- `costOfCall`: exhaustive over reported (null, 0, amount), `pricing`, price (none, full, without cache prices, with a tier), usage (none, zero, each type alone, all). **Property:** never negative, never `NaN`; more tokens never cost less; agrees with exact integer
  arithmetic in micro-dollars within one part in a billion.
- `acceptPrices`: property over random old and new lists: a price that moved more than 10 times never appears unheld; everything else is taken; the 20% edge both ways; held, then normal again.
- **13 #20:** random order of downloads, refused lists, person's prices and calls: the stored cost and `price_version` of an earlier call never change, and no call uses a refused version or an odd price.
- Person's prices: after random `PUT`s for a few models and two providers, `GET` gives exactly the last body of each model, of that provider only, and the same row `currentPrice` uses.
- `parsePriceList`: random JSON never throws; a cut list and an HTML page are refused.
- Job with a fake clock: daily, 1 h, 6 h, next day; two `checkNow` at once make one request; `stop` during a request; the setting off; the exact headers.
- Report the time to parse and store a made-up list of 5,000 models.

## Invariants
13 #20 (PROPERTY-TESTED); 13 #19, the part for one call (PROVEN (exhaustive)). `R2-6a`: a token type without a price makes the cost unknown (PROVEN (exhaustive)). `R2-6b`: nothing about this installation is sent with the price request (PROPERTY-TESTED).

## Bugs that could come back
Usage missing counted as free (`fixed-bugs-6` #11), 0.0 with an unknown status counted as free (#12), unknown cost shown as 0 (`fixed-bugs-1` #42).

## Out of scope
Reports, spend caps, the wiring of job and routes (task 12), other price sources, currencies.

**Done when** a call's cost follows the table for every case and no list can change the past.

## Rules (all RT.R2 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency.
Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never
`fc.configureGlobal`. No network and no real key; never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`,
`codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push. Don't edit the contract, `docs/API-CONTRACT.md`,
`docs/ARCHITECTURE.md`, a file of task 1 or 2, or a file another task owns: stop and say what is missing. Don't edit `docs/CODEMAP.md` or the two ledgers: put the exact
lines (map, invariants, bugs) in the report and the lead adds them in the same change. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.

