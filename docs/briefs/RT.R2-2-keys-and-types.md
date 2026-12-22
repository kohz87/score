# RT.R2-2 - Keys, guarded fetch and the types everyone builds against

Read `RT.R2-0-overview.md` first. **Written by the lead. Review: full** (keys, network). Starts after task 1. Paths are under `apps/server/src/`.

## Part A: new files

**1. `runtimes/score/types.ts`**: the provider types of design 4.1 unchanged (`ModelPart`, `ModelRequest`, `ModelEvent`, `Usage`, `ModelProvider`, `ToolSpec`, `OpaqueState`), and:
```ts
export const MODEL_ERROR_CODES = ['rate_limit','overloaded','network','timeout','incomplete','model_unavailable',
  'context_full','auth','bad_request','refused','protocol','redirected'] as const
export type TurnErrorCode = ModelErrorCode | 'output_limit' | 'turn_timeout' | 'spend_cap' | 'spend_unknown'
  | 'no_key' | 'provider_removed' | 'interrupted'
export interface ModelTarget { providerId: string; model: string; windowTokens: number | null }
export interface Entry { seq: number; turnId: string; role: 'user' | 'assistant'; text: string }
export interface TurnSpec {
  runId: string; turnId: string; input: string; persona: string; instructions: string
  targets: ModelTarget[]                 // 1 to 4: the agent's model, then its fallbacks
  effort: string | null; signal: AbortSignal
}
export interface TurnStore {             // task 5 implements it; every method commits before it resolves
  history(): Promise<Entry[]>            // live entries before this turn, oldest first
  beginCall(target: ModelTarget): Promise<number>                 // the `started` row; answers n
  endCall(n: number, end: { outcome: 'rejected' | 'failed' | 'cancelled'; code: ModelErrorCode | null }): Promise<void>
  commitStep(n: number, step: { text: string; usage: Usage | null }): Promise<void> // `ok` row, entry, totals
  show(delta: string): Promise<void>
  think(delta: string): Promise<void>
  spend(): Promise<'ok' | 'over' | 'unknown'>
}
export type TurnEnd = { status: 'completed' | 'failed' | 'cancelled'; code: TurnErrorCode | null; leftOutTurns: number }
export type ProviderFor = (providerId: string) => ModelProvider   // throws TurnError('no_key' | 'provider_removed')
export type RunTurn = (spec: TurnSpec, deps: { provider: ProviderFor; store: TurnStore; clock: Clock }) => Promise<TurnEnd>
export interface Clock { now(): number; sleep(ms: number, signal: AbortSignal): Promise<void> }
export type CallCost = { kind: 'reported' | 'estimated'; usd: number; priceVersion: number | null } | { kind: 'unknown' }
export type PriceCall = (call: { providerId: string; model: string; usage: Usage | null }) => CallCost   // task 6
```
`ModelError` and `TurnError` are classes with a `code`; a vendor's text is never kept on them. `LIMITS` holds the numbers of design 3.2 that R2 uses:
turn 30 min, first event 120 s, silence 90 s, reply 1 MB, 8 places, tries `[1000, 4000]` ms, `Retry-After` at most 60 s, `maxOutputTokens` 8192.

**2. `runtimes/score/sentences.ts`**: `sentenceOf(code: TurnErrorCode): string`, a `Record` without a default. This is the closed list:

| Code | Sentence |
|---|---|
| `rate_limit`, `overloaded` | The provider is too busy or is limiting requests. Try again in a few minutes. |
| `network` | Score couldn't reach the provider. |
| `timeout` | The provider stopped answering. |
| `incomplete` | The reply was cut off before it ended. |
| `model_unavailable` | The provider doesn't offer this model. Choose another on the agent's page. |
| `context_full` | This message is longer than the model can read. |
| `auth` | The provider refused the API key. Check it in Settings, Connections. |
| `bad_request` | The provider didn't accept the request. |
| `refused` | The model declined to answer. |
| `protocol` | The provider sent a reply that Score can't read. |
| `redirected` | The provider's address points somewhere else, so Score stopped. Check the address in Settings, Connections. |
| `output_limit` | The reply reached its length limit and stops here. |
| `turn_timeout` | I stopped after 30 minutes. Send "continue" to keep going. |
| `spend_cap` | This job reached its spending limit, so I stopped. Raise the limit and send your message again. |
| `spend_unknown` | This job has a spending limit and the cost of an earlier run isn't known, so I stopped. |
| `no_key` | This provider has no usable key. Add it in Settings, Connections. |
| `provider_removed` | This agent's provider was removed. Choose another on the agent's page. |
| `interrupted` | Score restarted while I was answering. |

**3. `runtimes/score/presets.ts`**: rows `{ id, label, kind, baseUrl, priceList: string | null, costField: 'openrouter' | 'xai' | 'nanogpt' | null }` for Anthropic, OpenAI, Google, OpenRouter,
NanoGPT and xAI, and `presetOf(kind, origin)`. Names in the price list are (unverified); mark them so.

**4. `runtimes/score/fake-provider.ts`**: `FakeProvider implements ModelProvider`, made from scripts of steps `{ event } | { wait: ms } | { fail: code, retryAfterMs? } | { cut: true } | { hang: true }`. It records
every request, obeys `signal`, and `scriptFor(input)` serves fake mode: `[fake:slow]`, `[fake:cut]`, `[fake:rate-limit]`, `[fake:no-usage]`, else a short text with usage.

**5. `redact-keys.ts`** (design 8.1): `redactKeys(text): string`. It removes every registered secret, then strict shapes: a prefix (`sk-`, `ghp_`, `github_pat_`, `AIza`, `xai-`, `AKIA`, `scm_`, `orc_`,
`xtc_`) with a random body of the real length, and a private key block from BEGIN through its key lines. Never the name rule: `const token = next()` and `orc_attempts` stay.
It runs on the whole text before any cut. The set of registered secrets stays in `redact.ts`, which exports a reader for it.

**6. `auth/provider-keys.ts`** (design 5.1, 5.2)
```ts
export function takeEnvironmentKeys(env: NodeJS.ProcessEnv): EnvironmentKeys // reads SCORE_KEY_*, then deletes them from env
export interface ProviderKeys {
  seal(ref: { id: string; origin: string }, key: string): { sealed: string; last4: string }
  keyFor(row: { id: string; origin: string; keySealed: string | null }): string | null
  describe(row): { key: { source: 'stored' | 'environment'; last4: string } | null; problem: 'unreadable' | 'env_no_origin' | 'env_other_origin' | null }
  hasEnvironmentKey(id: string): boolean
}
export function providerKeys(deps: { sealer: () => Sealer; environment: EnvironmentKeys }): ProviderKeys
```
Context `provider-key:v1:<id>:<origin>`. Keys of 16 to 512 printable ASCII characters. An environment key counts only when `SCORE_KEY_<ID>_ORIGIN` equals the stored origin; otherwise
**no key is used**, the stored one neither, and `describe` says why. Every key is registered with the redactor when it is read, sealed or opened at start.
Only the provider factory (tasks 3 and 12) may call `keyFor`: a static test lists its callers.

**7. `net/guarded-fetch.ts`** (design 5.4)
```ts
export function guardedFetch(rule: { origin: string; maxBytes: number; firstByteMs: number; idleMs: number }, base?: typeof fetch): typeof fetch
export class GuardedFetchError extends Error { code: 'other_origin' | 'redirected' | 'too_large' | 'timeout' | 'network' }
export function addressProblem(url: string, local: boolean): string | null
```
Another origin is refused before anything is sent; `redirect: 'error'` always; size and silence are watched while the body is read, and stopping aborts the request. `addressProblem`: https only, http
with `local`; no user name, password, query or fragment; cloud metadata addresses never (`169.254.169.254`, `fd00:ec2::254`, also as mapped IPv4); a typed private address needs `local`.

## Part B: edits
1. Packages (lead only, network): the four `@ai-sdk/*` packages, `@ai-sdk/provider`, dev `@types/json-schema`, exact versions, in `apps/server`. Licences and install scripts checked first; reasons in `docs/TASKLOG.md`.
2. `eslint.config.js`: `@ai-sdk/*` only in `runtimes/score/providers/`, `ai` nowhere. Later flat-config blocks replace `no-restricted-imports`, so each block carries the Hermes pattern too.
3. `redact.ts` and `hermes-plugin/score_bridge/redact.py`: the shapes `AIza` + 35 and `xai-` + 20 or more, alike in both.
4. `scripts/score`, `service_env_content`: skip `SCORE_KEY_*` and `SCORE_V2_ACCEPT_HOME`, and print the skipped **names** to stderr. Edited as text and tested through the launcher tests' harness.
5. A test setup file that makes the global `fetch` throw in every server test (13 #23); tests that start a loopback server ask for the real one by name.

## Tests
- Keys: property over random ids, origins and changes of address: a sealed key opens only for its own pair; an environment key never serves another address; a broken `sealing.key` gives `unreadable`, no other key.
- `redactKeys`: text without a key comes back byte for byte (random text and this repository's own sources); a key planted anywhere, glued or before a cut, is gone (13 #31).
- `guardedFetch`: other origin, 301-308, one byte too many, silence, abort. One test uses a real loopback server for the redirect.
- `sentenceOf` over every code; `FakeProvider` against its scripts; ESLint on a planted import; the launcher test with a made-up `SCORE_KEY_X`: value and name are not in the file.

## Invariants to add
13 #16 (PROPERTY-TESTED), 13 #31 first half (PROPERTY-TESTED), 13 #23 (PROVEN (static check): the setup throws). `R2-2a`: only the provider factory opens a key (PROVEN (static check)).
`R2-2b`: `redactKeys` removes every registered secret `redact` removes (PROPERTY-TESTED).

## Bugs that could come back
`fixed-bugs-1` #3, #14, #15 (redactors differing, PEM tails), `fixed-bugs-2` #91 (cut before redaction), `server-contract.md` rows 20 and 34: `redact*.test.ts` and `sealing-signature.fixed-bugs-4.test.ts` stay unchanged.

## Out of scope
Real adapters, routes, prices, wiring.

**Done when** tasks 3, 4, 5, 6 and 10 compile against these files unchanged.

## Rules (all RT.R2 briefs)
As in `RT.R2-1-foundation.md`, "Rules", with one exception: the lead's package step in part B 1.
