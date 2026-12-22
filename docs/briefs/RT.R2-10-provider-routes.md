# RT.R2-10 - Provider and key routes, and who can read a key

Read `RT.R2-0-overview.md` first, then RT-runtime 5.1-5.3 and 12.2. **Goal:** the routes that add a provider, take its key once and never give it back, and that name every agent that could read it.
**Review: full** (keys). Starts after task 2. Beside 3, 4, 5, 6. Paths are under `apps/server/src/`.

## Part A: new files (Haiku). There is no part B

**1. `domain/model-providers.ts`**: the SQL on `model_providers`, without any key in clear text.
```ts
export function providerRow(sqlite, id): ModelProviderRow | null          // not removed
export function listProviderRows(sqlite): ModelProviderRow[]
export function insertProvider(sqlite, body, now) ; patchProvider(...) ; removeProvider(...)
export function setSealedKey(sqlite, id, origin, { sealed, last4 }, now): boolean // only while the origin is still this one
export function clearKey(sqlite, id, now): void
export function agentsUsing(sqlite, id): string[]                          // model or fallback of a profile that isn't removed
export function originOf(baseUrl: string): string
```

**2. `domain/key-readers.ts`** (design 5.3, 13 #17): `keyReaders(agents: AgentSummary[], facts: { codexConfined: boolean; confinedScoreLocal: boolean }): KeyReader[]`, pure. A table `Record<Engine, (facts) => boolean>`, so a new engine doesn't compile without an answer, and no quoted engine name is added (`scripts/engine-comparisons.test.mjs`):

| Engine | Named |
|---|---|
| `hermes` | always |
| `codex` | unless `codexConfined` |
| `score` | never in R2: it runs no command |
| null (an engine that isn't run any more) | never: it starts nothing |

Sorted by id. Both facts are `false` until task 11's part B says otherwise. An agent list that can't be read is an error (`503 agents_unknown`, "Score couldn't list the agents, so it can't say who could read this key."), never an empty list.

**3. `http/model-providers.ts`**: `registerModelProviderRoutes(app, { db, port, keys, security, provider, facts, clock })`

| Route | Rules |
|---|---|
| `GET /api/model-providers` | `ModelProvider[]`; `key` and `keyProblem` from `ProviderKeys.describe` |
| `POST /api/model-providers` | `CreateModelProviderRequest`; 201; no key in it |
| `PATCH /api/model-providers/:id` | A new `baseUrl` needs `password`. **When the origin changes, the stored key is deleted in the same statement.** While an environment key is set: `409 key_from_environment` |
| `DELETE /api/model-providers/:id` | `409 provider_in_use` with the agents in `details` while any profile names it; else `removed_at` and no key; its id can't be used again |
| `GET /api/model-providers/key-readers` | `KeyReader[]` |
| `PUT /api/model-providers/:id/key` | `PutModelKeyRequest`, below; answers the `ModelProvider` |
| `DELETE /api/model-providers/:id/key` | `{ password }` |
| `GET /api/model-providers/:id/models` | `provider(id).listModels(signal)`; a `ModelError` becomes `502 provider_error` with `sentenceOf(code)` |

**`PUT …/key`, in this order:**
1. `humanGuard`; the idempotency receipt with `secretBody: true` (`http/idempotency.ts`); `cache-control: no-store` on every answer of this file.
2. `security.verify(password, sessionKey(cookie))`, as in `http/shares.ts`. Without a security service: `501 unsupported`.
3. The provider exists; no environment key is set for it (`409 key_from_environment`, "This key comes from the environment. Change it there.").
4. The key: 16 to 512 characters, printable ASCII without spaces at the ends (they are refused, not trimmed in silence).
5. The readers are computed **now**. `acceptReaders`, as a set, must equal them, else `409 readers_changed` with the new list in `details`, and nothing is stored.
6. Seal for `{ id, origin }`, register with the redactor, `setSealedKey` with the origin that was sealed for: if the address changed meanwhile it returns false, `409 conflict`, "The address changed. Check it and add the key again."
The request body is not logged, and no error holds a part of it.

**Addresses:** `addressProblem(baseUrl, local)`, as `422 bad_address` with its sentence. An address is stored as `new URL(baseUrl).href` without a slash at its end, never as typed: the contract accepts `HTTPS://…`, the CHECK of 0115 doesn't. `pricing: 'list'` only for an origin that `presetOf` knows (`422 bad_request`, "Score has no price list for this address."); `free` only for `local`.
`anthropic`, `openai` and `google` with another origin than their preset's are allowed, and are then `person` or `none`. Ids: the contract's rule, and not one that was removed (`409 conflict`).

**4. `domain/provider-factory.ts`**: `createProviderFor({ db, keys, create }): ProviderFor`: reads the row at each call (a new key or address counts from the next call on), throws `TurnError('provider_removed')`. `create` is `createProvider` of task 3, or in fake mode one that gives a
`FakeProvider`. Task 12 hands it over; here a stub is used.

## Errors
`key_from_environment`, `readers_changed`, `provider_in_use`, `bad_address`, `agents_unknown`, `provider_error`, `conflict`, `not_found`, `bad_request`, `unsupported`. Search the server for each before using it; an existing word with the same meaning wins.

## Tests (`apps/server/test/model-providers/`)
`buildApp` with a temporary home; the test calls `registerModelProviderRoutes` itself on the app it returns, before the first `inject` (as `app.test.ts` does): task 12 wires the real one. All keys are made up. No network: `provider` is a `FakeProvider`.
- **Property (13 #15, the route part):** random keys from both sources, planted before the first request; every route, right and wrong bodies, errors, the log, the events, the stored receipts and the database file are searched: a key appears nowhere, only its last 4 characters. Also when the key is
  the password, the label or part of the address.
- **Property (13 #16):** random order of "set key", "change address", "change it back", "remove", environment keys with matching and other origins: `keys.keyFor` gives a key only for the origin it was given for.
- Readers: exhaustive over engine and facts. A Hermes agent added between the read and the PUT: 409 with the new list, nothing stored; then accepted.
- A changed address inside the same origin (another path) keeps the key; another port, host or scheme deletes it.
- Wrong password, locked-out password, no password set, an unpaired browser: today's answers, and no key stored.
- The same request twice with one `Idempotency-Key`: one write, the same answer. The same `Idempotency-Key` with another key in the body is refused, and the receipt in the database holds no hash that could be tried against guesses (`secretBody`).
- A damaged `sealing.key` made in the test's own home: `keyProblem: 'unreadable'` and "Add this key again" is possible after it is replaced; the server still starts.
- Two tabs putting two keys at once: the last one wins and `last4` belongs to the sealed key.

## Invariants
13 #15 (route part) and 13 #16 (PROPERTY-TESTED). 13 #17 is added as COUNTEREXAMPLE (OPEN): Hermes agents until R7, Codex until it is confined. `R2-10a`: a key is stored only after the person named every agent that could read it at that moment (PROPERTY-TESTED).
`R2-10b`: a key and its address change in one transaction (PROPERTY-TESTED).

## Bugs that could come back
A receipt that lets a guess be checked (`settings-receipts.fixed-bugs-5.test.ts`, `fixed-bugs-5` "plain hash instead of the keyed one"); a receipt replayed for another request (`fixed-bugs-1` #11); answers with a secret that may be cached (`fixed-bugs-4` #96); the sealed value's one spelling (`docs/invariants/server-contract.md` row 34).

## Out of scope
Real provider calls, prices, the screen, confining anything, `/api/settings/providers/*` (it stays Hermes's), wiring.

**Done when** a key goes in once, is named with its readers, never comes out, and never follows a changed address.

## Rules (all RT.R2 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency.
Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never
`fc.configureGlobal`. No network and no real key; never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`,
`codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push. Don't edit the contract, `docs/API-CONTRACT.md`,
`docs/ARCHITECTURE.md`, a file of task 1 or 2, or a file another task owns: stop and say what is missing. Don't edit `docs/CODEMAP.md` or the two ledgers: put the exact
lines (map, invariants, bugs) in the report and the lead adds them in the same change. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.

