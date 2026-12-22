# RT.R2-3 - The four provider adapters

Read `RT.R2-0-overview.md` first, then RT-runtime 4. **Goal:** one `ModelProvider` per kind over the `@ai-sdk/*` provider packages, that never takes a broken reply for a good one.
**Review: full** (network, keys). Starts after task 2. Beside 4, 5, 6, 10. Paths are under `apps/server/src/runtimes/score/providers/`.

## Part A: new files (Haiku). There is no part B

| File | What |
|---|---|
| `create.ts` | `createProvider(row, deps): ModelProvider`, the only place that asks for a key |
| `sdk-stream.ts` | One reader of the packages' stream parts, used by all four kinds |
| `sdk-request.ts` | `ModelRequest` to the packages' call options |
| `errors.ts` | Any thrown value or error part to `ModelError` |
| `openai-compatible.ts`, `anthropic.ts`, `openai.ts`, `google.ts` | Make the package's model object; differences only |
| `reported-cost.ts` | The cost field of a preset: pure |
| `list-models.ts` | Model lists per kind |

```ts
export interface ProviderRow { id: string; kind: ProviderKind; baseUrl: string; origin: string; local: boolean; keySealed: string | null }
export function createProvider(row: ProviderRow, deps: { keys: ProviderKeys; fetch?: typeof fetch }): ModelProvider
```

### Behaviour
1. `createProvider` always passes `baseURL`, `apiKey` and `fetch: guardedFetch({ origin: row.origin, maxBytes: 32 MB, firstByteMs: 120000, idleMs: 90000 }, deps.fetch)`. Without a key a `local`
   provider gets the fixed word `local`; any other throws `TurnError('no_key')` before a request. The key is in no error, log or property of the returned object.
2. **A reply is good only if** a `finish` part came, its reason is not `error` or `interrupted`, and no `error` part came before it. Otherwise throw: the code of the error seen, else `incomplete`.
   Nothing after a `finish` or an `error` is read. A stream that ends without `finish` is `incomplete`.
3. **`finish` is the only place with calls and usage.** Map the reason to `stop`, `length`, `refused` (content filter) or `tool_calls`. Tool-call parts are given only with a good `finish`; Score parses
   their arguments itself, and arguments that aren't JSON make the reply `protocol`. R2 sends no tools; the loop treats a call as `protocol`.
4. **Usage** is `null` unless the reply was good and the vendor sent both input and output. Input includes cached tokens, output includes reasoning. A negative, fractional or not finite number makes the
   whole usage `null`. An all-zero usage for a reply with text is `null` too. A missing cached, written or reasoning count is 0 only when the vendor has no such field.
5. `text` and `thinking` parts pass through as they arrive; empty ones are dropped, and so are vendor warnings and sources.
6. **Errors by status:** 401, 403 `auth`; 404 `model_unavailable`; 408, 504 `timeout`; 429 `rate_limit`; 500, 502, 503, 529 `overloaded`; 400, 413, 422 `context_full` when the vendor's own error **code**
   says so (a table per kind; no search in free text except the phrases listed there), else `bad_request`. `GuardedFetchError`: `other_origin` and `redirected` become `redirected`, `too_large` becomes
   `protocol`, `timeout` and `network` stay. Anything unknown is `protocol`. `Retry-After` is seconds or a date, else null. The vendor's text is dropped, also from `cause`.
7. An abort of `signal` ends the stream at once and throws the signal's reason, never a `ModelError`.
8. Nothing here retries, and the packages' own retries are off. `maxOutputTokens` is always sent. `effort` is sent only where the kind has such an option (a table; an unknown level is not sent).
9. `system` goes as the system part, never as a user message. R2 sends no images: an `image` part becomes the text "[image not shown to this model]".
10. `reportedUsd`: OpenRouter `usage.cost`; xAI `cost_in_usd_ticks` / 10^10; NanoGPT `x_nanogpt_pricing`, in USD only. **All three are (unverified)** in the design. A field that is missing, not finite,
    negative or in another currency gives null. xAI and NanoGPT stay behind a constant `VERIFIED = false`, which gives null, until the owner's recorded replies confirm the field and its unit.
11. `listModels`: each kind's model list address with that kind's headers, at most 2000 entries of at most 200 characters, 15 s. A context length only when the answer has one.

No price, no database, no retry and no sentence belongs here. Only these files import `@ai-sdk/*`.

## Fixtures and the recording script
- `apps/server/test/fixtures/providers/<kind>/`: hand-made bodies as sent on the wire, with a `README.md` that says "made up, not recorded". Cases: text, reasoning, refusal, length, 401, 404, 429 with
  `Retry-After`, 503, context full, an error event after text, bad JSON in the middle, a tool call with cut arguments, a reply without usage, one with zero usage.
- `scripts/record-provider-fixture.mjs`, for the owner's use only: it takes a kind, an address, a model and the name of the variable that holds the key, sends one fixed prompt, and writes the body without
  headers, ids and account fields. No test and no coder runs it. A test runs its cleaning function on made-up bodies.

## Tests (`apps/server/test/score/providers/`)
- One shared suite over the four kinds, with an injected `fetch` that serves the fixtures.
- **Property (13 #30):** cut each fixture at every event and at random bytes: the adapter throws, or, for a cut after the last needed byte, gives the same result as the whole body. Never a `finish` for a cut
  reply, never a tool call. Show first which bare packages take a cut stream as good.
- Property: random chunk sizes give the same events. Random usage objects: a number is given only when rule 4 allows it.
- `errors.ts`: exhaustive over the status table and each `GuardedFetchError`. A made-up key in a vendor's error text is not in the thrown error, its `cause` or its JSON.
- The request of each kind: address, `redirect: 'error'`, the key only in its own header, `maxOutputTokens` present.
- With made-up key variables of the vendors set in the test's own environment and no key given: they are not used.
- A search over all fixtures for key shapes finds none.

## Invariants
13 #30 (PROPERTY-TESTED). `R2-3a`: usage is a number only for a reply that ended well (PROPERTY-TESTED). `R2-3b`: no text of a vendor's error leaves this folder (PROPERTY-TESTED).
`R2-3c`: `@ai-sdk/*` is imported only here and `ai` nowhere (PROVEN (static check), the ESLint rule of task 2).

## Bugs that could come back
A reply with its usage missing counted as free (`fixed-bugs-6` #11); status unknown with 0.0 counted as free (#12); a token split over stream frames left readable (`fixed-bugs-1` #13).

## Out of scope
Tools, images, reasoning state sent back, prompt caching, real recordings, the live check.

**Done when** the shared suite is green for four kinds and no cut stream passes as complete.

## Rules (all RT.R2 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency.
Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never
`fc.configureGlobal`. No network and no real key; never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`,
`codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push. Don't edit the contract, `docs/API-CONTRACT.md`,
`docs/ARCHITECTURE.md`, a file of task 1 or 2, or a file another task owns: stop and say what is missing. Don't edit `docs/CODEMAP.md` or the two ledgers: put the exact
lines (map, invariants, bugs) in the report and the lead adds them in the same change. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.
