# RT.R2-1 - Foundation: home check, migrations, contract, engine seam

Read `RT.R2-0-overview.md` first. **Written by the lead. Review: full** (migrations). Nothing here talks to a provider or stores a key.
**Order inside the task:** home check, then the four migrations, then the contract, then the seam. The home check is merged first or in the
same merge: without it, 0114 could upgrade a 3.x home (design 11.1).

## Part A: new files

**1. `apps/server/src/installation-v2-home.ts`** (design 11.1)
```ts
export const V2_HOME_FILE = 'v2-home'
export type HomeKind = 'new' | 'own' | 'migrated' | 'accepted' | 'foreign'
export function homeKind(facts: {
  appliedMigrations: number            // 0 when there is no table
  has0114: boolean
  marker: string | null                // content of v2-home, trimmed
  installationId: string | null
  acceptHome: string | null            // SCORE_V2_ACCEPT_HOME
  home: string                         // real path
}): HomeKind                           // pure
export function assertV2Home(sqlite, home, installationId, env): void // throws before anything is written
```
`migrated` when 0114 is applied; else `new` with no applied migration; else `own` when the marker equals the installation id (and there is
one); else `accepted` when `acceptHome` is absolute and its real path equals `home`; else `foreign`. `foreign` throws: "This folder belongs to
Score 3. Version 2 needs a folder of its own: set SCORE_HOME to a new one." A `copiedFrom` entry alone is still `foreign`. `new`, `own` and
`accepted` write the marker (`writeDurable`, id as content) **after** `migrate` succeeded. With an unresolved installation only `new` and
`migrated` pass and no marker is written. Fake mode follows the same rules.

**2. Migrations**, SQL copied from design 12.1 without changes: `0114_model_prices.sql`, `0115_model_providers.sql`, `0116_agent_profiles.sql`,
`0117_score_transcripts.sql`. That SQL was never run. If a statement fails or allows what 13 #19 forbids, fix the design text and the file together.

**3. Contract files** (first the text in `docs/API-CONTRACT.md`, a new section "Score agents and model providers")
- `packages/contract/src/model-providers.ts`: `ModelProviderSchema`, `KeyReaderSchema`, `PutModelKeyRequestSchema`, `ModelChoiceSchema` as in design 12.2, plus:
```ts
keyProblem: z.enum(['unreadable', 'env_no_origin', 'env_other_origin']).nullable()   // on ModelProvider; key is null then
inUseBy: z.array(AgentIdSchema)                                                       // on ModelProvider
CreateModelProviderRequest = strictObject({ id, kind, label, baseUrl, local, pricing })
PatchModelProviderRequest = strictObject({ label?, baseUrl?, local?, pricing?, password? }) // password only for baseUrl
DeleteModelKeyRequest = strictObject({ password })
ProviderModel = { model: string(1..200), label: string, contextTokens: int | null }
ProviderModelsResponse = { items: ProviderModel[] (max 2000) }
```
- `packages/contract/src/agent-profiles.ts`: `AgentProfileSchema`, `PutProfileTextRequestSchema` as in design 12.2, plus `ScoreAgentCreateSchema = strictObject({ id:
  ProfileNameSchema, name (1..100), role (max 200, default ''), style: AgentStyleSchema, model: ModelChoiceSchema, effort? })` and `PatchAgentProfileRequest =
  strictObject({ name?, role?, model?, effort?, fallbacks? })`, at least one field. `sandbox`, `network` and `workspace` are read-only in R2.
  Limits: `PROFILE_TEXT_WARN_BYTES` 32768, `PROFILE_TEXT_MAX_BYTES` 262144, measured in UTF-8 bytes. `EngineChangePreview` waits for R3.
- `packages/contract/src/prices.ts`: `PriceStatusSchema` with `fetchedAt` nullable; `PutPriceSettings = { updateDaily }`; `PersonPriceRequest = strictObject({ model,
  inputUsd, outputUsd, cacheReadUsd: number | null, cacheWriteUsd: number | null })`, USD per million tokens, each 0..100000.

## Part B: edits

1. `start-server-state.ts`: `assertV2Home` between `openDatabase` and `migrate`, the marker after it. `installation-confirm.ts`: `confirmCopy` writes the
   marker with the new id, before the registry entry. SQLite makes `-wal` and `-shm` when it opens: the file `score.db` itself must stay
   byte for byte the same for a refused home (13 #28).
2. Contract edits: `CostSourceSchema` gains `score`; the lists of cost sources allow 4 instead of 3 (`orchestration.ts`, `orchestration-limits.ts`
   twice, `workflows.ts`). `ReportsSchema`: `totals.spendUnknownRuns` and `byAgent[].spendUnknownRuns`, `int >= 0`, optional. `AgentDetailSchema.personality.source`
   becomes `'SOUL.md' | 'profile'`. Export the new files from `index.ts`; raise `CONTRACT_VERSION` as earlier changes did.
3. `domain/engine/run-records.ts`: `cost_kind` uses `CostKindSchema` (it refuses a stored `reported` today).
   `ENGINE_CAPABILITIES` gains `ownProviders`, true for `score` only: its models come from `/api/model-providers`. Tasks 9 and 13 ask it instead of a name.
   New `domain/model-provider-ref.ts`: `providerRef(sqlite, id): { id; kind; label; origin; pricing } | null` (not removed). Tasks 6, 8 and 9 read providers
   through it; a removed one's price needs `{ removed: true }`. Everything else on that table is task 10's.
4. `engines/engine-of.ts`:
   - `runtimeOfAgent`: an `agent_profiles` row with `removed_at IS NULL` decides alone and gives its `engine`; otherwise today's rules.
   - `engineOfRuntime('score')` is `'score'`.
   - `capabilitiesOf(sqlite, agentId): EngineCapabilities | null` (null: an engine that is not run any more).
   - `isCodingIdTaken` becomes `isIdTaken`: true for a row in either table, removed or not. Callers: `profiles-begin.ts`, `profiles-preview.ts`
     (name change only; the lead makes these two edits here).
5. `engines/registry.ts`: `enginePort({ …, score })`, kept in `parts` like `coding` (the comparison includes it).
```ts
export interface ScoreEngine extends AgentEngine {
  readonly engine: 'score'
  hasPlace(): boolean
  workspaceOf(agentId: string): string | null
  recover(): Promise<void>
  close(): Promise<void>
}
// EngineRegistry gains
hasPlace(agentId: string): boolean   // true for every engine but score; score without its part: true
```
   `keeper('score')` answers the part, else `absentEngine`. `engineFor` refuses a removed profile with today's `422 agent_removed`. `listAgents`,
   `listAgentDetails` and `workspaceOf` include Score agents; an id present in Hermes and in `agent_profiles` is listed once, from its engine.

## Tests
- `homeKind`: exhaustive over applied (0, 113, 114), marker (none, own, other), installation id, `acceptHome` (none, this home, a link to it, another, relative).
  A start on a foreign home: same hash of `score.db`, no marker, the sentence above. `confirmCopy`, then a start: passes.
- Migrations on a database with 0001-0113 and rows in rooms, jobs, runs, coding agents: every old row unchanged, `foreign_key_check` empty.
  Then the CHECKs of 0117: every pair of outcome and cost kind, with and without tokens and a price version, against the table in design 6.1.
- `engineOf`: property over random rows in `coding_agents`, `agent_profiles`, `agent_lifecycle` and `agents_proj`: one engine, a live profile wins,
  a removed profile decides nothing. Extend `engine-registry.property.test.ts` and `stored-engines.property.test.ts`; weaken nothing.
- Contract cases for each new schema: an id ending in `-origin`, a key of 15 and 513 characters, unknown fields, `password` in no response schema.
- `readRun` accepts each value of `CostKindSchema`.

## Invariants to add
13 #28 (PROVEN (exhaustive)). 13 #19, the database part (PROVEN (database)). `R2-1a`: every value of `CostKindSchema` and `RuntimeSchema` can be read back
from `runs` (PROVEN (exhaustive)); it closes the open row R2.4. `R2-1b`: an id is in at most one list of agents that take work (PROPERTY-TESTED).

## Bugs that could come back
Ids reused across engines (`apps/server/test/engines/reused-ids.property.test.ts`); a copied home taking over an identity
(`apps/server/test/installation.test.ts`); a table rebuild losing a CHECK (`fixed-bugs-4` #81).

## Out of scope
Any key, `fetch`, timer or route. 0118 and later. Changing an agent's engine (R3). The move from 3.x (RT.M).

**Done when** v2 refuses a 3.x home untouched, starts on a new one, and the later tasks compile against the contract and the seam.

## Rules (all RT.R2 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: `lead`, `builder`, `reviewer`, `designer`. No new dependency. Never
weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns` and never
`fc.configureGlobal`. No network, no real key; never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`, `codex`
or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push. One test suite at a time on this machine.
