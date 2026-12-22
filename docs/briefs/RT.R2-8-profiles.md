# RT.R2-8 - Score agents: create, read, change, remove

Read `RT.R2-0-overview.md` first, then RT-runtime 2.2 (points 1 and 3) and 9. **Goal:** the profile of a Score agent and its routes. No turn is run here.
**Review: light** (no key, no shell, no money). Starts after task 1. Beside 7, 9, 11. Paths are under `apps/server/src/`.

## Part A: new files (Haiku)

**1. `domain/score-agents/store.ts`**: the only SQL on `agent_profiles` and `agent_profile_texts` apart from `engines/engine-of.ts`.
```ts
export interface ScoreAgentRow {
  id: string; name: string; role: string; model: ModelChoice; effort: string | null; fallbacks: ModelChoice[]
  createdAt: string; updatedAt: string
}
export function getScoreAgent(sqlite, id): ScoreAgentRow | null      // engine score, not removed
export function listScoreAgents(sqlite): ScoreAgentRow[]             // by id
export function insertScoreAgent(sqlite, input, now): void
export function patchScoreAgent(sqlite, id, patch, now): void
export function profileTexts(sqlite, id): { persona: ProfileText; instructions: ProfileText } // no row: text '', revision 0
export function saveProfileText(sqlite, id, section, text, baseRevision, now): number         // 409 when stale
export function removeScoreAgent(sqlite, id, now): void              // sets removed_at; the row and the texts stay
```

**2. `domain/score-agents/detail.ts`**: `scoreAgentDetails(sqlite, providerLabel): AgentDetail[]`, what the engine's `agents()` answers (task 12 hands it over). `runtime` and `engine` are `score`; `served` true; `model.via` the provider's label, "Provider removed" when
it is gone; `model.fallback` the first fallback's name; `personality` the first lines of Persona with source `profile`; no tools, skills or memory; `worksIn` null; the style from `agent_styles`. Status and activity as `domain/agent-status.ts` derives them from runs.

**3. `domain/score-agents/lifecycle.ts`**: `removeAgent(...)`, in one `ingest.submit`: `removed_at` set, its lifecycle and projection set as removing a coding agent does today, `syncTeamRoomMembers(sqlite, now, [id])`,
and its `mcp_access` row deleted, as `runtimes/coding/store.ts` does (a Hermes agent that takes the id later must not find its token). Its Direct chat, runs and transcript stay.

**4. `http/score-agents.ts`**: `registerScoreAgentRoutes(app, { db, ingest, port, clock, onRemoved })`

| Route | Does |
|---|---|
| `POST /api/score-agents` | `ScoreAgentCreateSchema`; 201 with `AgentProfile` |
| `DELETE /api/score-agents/:id` | 204. While a turn is pending or active: `409 agent_busy`, "This agent is working. Stop it first." |
| `GET /api/agents/:id/profile` | `AgentProfile`. For an agent of another engine: `409 unsupported`, in the words of `engines/guard.ts` but naming Score |
| `PATCH /api/agents/:id/profile` | `PatchAgentProfileRequest` |
| `PUT /api/agents/:id/profile/:section` | `persona` or `instructions`, with `baseRevision`; answers the new `ProfileText` |

Every write has `humanGuard` and `requestIdempotency`, and publishes through `reconcileAgents`.

### Rules
- **An id exists once:** refused with `409 conflict`, "An agent with this ID already exists.", when it is `default`, in `agent_profiles` or `coding_agents` (removed too: `isIdTaken`), in `agent_lifecycle`, or in `port.engines.listAgents()`. Checked again inside the transaction, as
  `POST /api/coding-agents` does, because the list was read before it.
- **Model and fallbacks:** each provider must exist and not be removed (`providerRef` of task 1), else `422 provider_missing`, "Choose one of your providers." The same provider and model twice in the chain: `422 bad_request`. The model's name is not checked against a list.
  A provider without a key is allowed: the turn says so.
- **Effort:** null or one of `CHAT_EFFORT_LEVELS`.
- **Texts:** over 262,144 UTF-8 bytes: `413 too_large`, "This text is longer than 256 KB." Over 32,768 the screen warns; the server takes it. Stored exactly as sent, without redaction (as SOUL.md and coding instructions are today); a NUL character is refused. Saving the same text gives a
  new revision. **A stale `baseRevision`: `409 conflict`** with the current text and revision in `details`, and nothing is written.
- **Text never changes a typed setting** (design 9). Nothing parses Persona or Instructions.
- `sandbox`, `network` and `workspace` are answered as stored (docker, off, null) and refused in every request. **No folder is made in R2.**
- Name and role: trimmed, one line. They change the display only, never the id.

## Part B: edits (Sonnet)
1. `http/coding-agents.ts` (304 lines): the check for a taken id uses `isIdTaken`, before the wait and inside the transaction. One counted lookup of `getCodingAgent` goes, so the number in `scripts/engine-comparisons.test.mjs` goes down: report it, the lead changes that file.
2. Nothing else. `profiles-begin.ts` and `profiles-preview.ts` were changed by task 1; the style route `PATCH /api/agents/:id/style` already writes `agent_styles` for any agent that isn't a coding one: show it with a test.

## Tests (`apps/server/test/score-agents/`)
`buildApp` with a fake port and a `ScoreEngine` stub whose `agents()` is `scoreAgentDetails`; the test calls `registerScoreAgentRoutes` itself on the app it returns, before the first `inject` (as `app.test.ts` does with its own
routes), because task 12 wires the real one. Providers are inserted as rows.
- **Property:** random creates, removals and re-creates of the same few ids by all three engines, two of them at once: an id never has two owners, and a used id is never given to a new Score or Codex agent.
- **Property:** two editors saving a text in random order with random `baseRevision`: no accepted save is lost without a 409, revisions go up by one.
- Every line of "Rules", with the exact error word. A request with `sandbox: 'local'`, `network: true` or a workspace is refused. "You may use the network" as Instructions changes no setting.
- 262,144 bytes and one more, with 3-byte characters.
- Create: the agent is in `GET /api/agents` with engine `score`, once, and `GET /api/rooms` gives it a Direct chat. Remove: it leaves both lists, old messages keep its name, and its id stays taken.
- Hermes and Codex agents: `GET`, `PATCH` and `PUT` on a profile refuse and no Hermes call is made (the raw port records calls).
- A repeated POST with the same `Idempotency-Key` makes one agent.

## Invariants
13 #27 for three engines (extend its row's tests; PROPERTY-TESTED). `R2-8a`: an accepted text save never overwrites a revision its author hasn't seen (PROPERTY-TESTED). `R2-8b`: no profile text changes a typed setting (PROVEN (types): `saveProfileText` takes no setting).

## Bugs that could come back
A removed agent's id used again and marked Removed (the comment in `POST /api/coding-agents`, `reused-ids.property.test.ts`); a style lost to a refresh that began earlier (`readAgentStyle`); a retried create making two (`fixed-bugs-6` #47).

## Out of scope
Providers and keys, running a turn, changing an agent's engine, copying from Hermes, workspaces, the screens.

**Done when** a Score agent can be made, edited by two people without loss, and removed, and no other engine's agent is affected.

## Rules (all RT.R2 briefs)
Follow AGENTS.md, licensing included, and RT-runtime 16. Files at most 450 lines, tests too. No persona names: use `lead`, `builder`, `reviewer`, `designer`. No new dependency.
Never weaken, skip or delete a test of a fixed bug; a new bug gets a test that fails without the fix. Property tests use fast-check with modest `numRuns`, never
`fc.configureGlobal`. No network and no real key; never read `~/.score`, `~/.hermes`, `~/.codex`, `.env`, `auth.json` or any secret file; never run `scripts/score`, `hermes`,
`codex` or `claude`; leave ports 8740, 8741 and 8790 alone; no `pkill`, `killall`, `git stash`, commit or push. Don't edit the contract, `docs/API-CONTRACT.md`,
`docs/ARCHITECTURE.md`, a file of task 1 or 2, or a file another task owns: stop and say what is missing. Don't edit `docs/CODEMAP.md` or the two ledgers: put the exact
lines (map, invariants, bugs) in the report and the lead adds them in the same change. Coders run `pnpm lint`, `pnpm format:check` and `pnpm typecheck`; the lead runs the tests.
**Report:** files changed, lines added and removed, measured time of what changed, check results, map and ledger lines, open questions.

