# RT.R4-1 - Foundation: split, contract, one migration, prompt parts

Read `RT.R4-0-overview.md` first, then RT-runtime 3.1, 8, 12. **Written by the lead. Size 1.5 h. Review: full** (migration). Starts when R3-8 and R3-9 are on `v2`. Paths are under `apps/server/src/`.

## Part A: a pure move, in a change of its own
`http/agent-tabs.ts` (161 lines) holds four subjects. Move, unchanged:
- `http/agent-skills.ts`: the four skill routes, the hub route included.
- `http/agent-memory.ts`: the three memory routes.
- `http/agent-tab-support.ts`: `mutation` and `announce`, used by all.
- The zod schemas these routes take from `hermes/index.ts` (`AddMemorySchema`, `MemoryIdSchema`, `MemoryQuerySchema`, `SkillNameSchema`, `PatchSkillSchema`) go to `packages/contract/src/agent-tabs.ts`; `hermes/agent-tabs.ts` re-exports them until R7.

**Proof:** a line comparison with moves only; every test of these routes unchanged. Audit first (AGENTS.md): list what is unused, with proof.

## Part B: the migration (planned number 0123; the lead takes the next free one when it lands)
`score_memory_and_skills.sql`. Rewind and compaction need none: `score_entries.rewound_at`, `covers_to`, role `summary` and `model_calls.purpose = 'compact'` exist since 0117.
```sql
CREATE TABLE score_memory (
  id TEXT PRIMARY KEY CHECK (id GLOB '[mu]-*' AND length(id) = 14), -- the ids the contract has: m- agent notes, u- about the person
  agent_id TEXT NOT NULL, text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 2000),
  written_by TEXT NOT NULL CHECK (written_by IN ('agent', 'person')),
  run_id TEXT, -- no foreign key: the note outlives a deleted run
  created_at TEXT NOT NULL, removed_at TEXT,
  CHECK ((written_by = 'agent') = (run_id IS NOT NULL))
) STRICT;
CREATE INDEX score_memory_live ON score_memory(agent_id, created_at) WHERE removed_at IS NULL;
CREATE TABLE score_skills (
  name TEXT PRIMARY KEY CHECK (length(name) BETWEEN 1 AND 64), description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 500),
  digest TEXT NOT NULL CHECK (length(digest) = 64), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE score_skill_files (
  skill TEXT NOT NULL REFERENCES score_skills(name) ON DELETE CASCADE,
  path TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 200), text TEXT NOT NULL CHECK (length(CAST(text AS BLOB)) <= 262144),
  PRIMARY KEY (skill, path)
) STRICT, WITHOUT ROWID;
CREATE TABLE score_skill_agents ( -- no row: this agent doesn't have the skill
  skill TEXT NOT NULL REFERENCES score_skills(name) ON DELETE CASCADE, agent_id TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (skill, agent_id)
) STRICT, WITHOUT ROWID;
```
A removed note keeps its row without its text shown anywhere, so an old run's step still has something to point at; "Delete" by a person sets `text` to one space and `removed_at`. (The person asked for it to be gone, so it is gone.)
**Rehearsal:** the whole chain on an empty and on a used database in memory; `foreign_key_check` empty; `db-schema.invariants.test.ts` and `db-constraints.invariants.test.ts` extended with one bad row per CHECK.

## Part C: contract (doc first, then `packages/contract`)
- `MemoryItem.source` for Score notes: `Agent notes` or `About you`, as today. `MemoryPage.writable` is absent or true for Score. No new shape.
- `TeamSkillSchema { name, description, files: { path, bytes }[], agents: AgentId[], updatedAt }`; `GET /api/skills`, `PUT /api/skills/:name` `{ files: { path, text }[], baseDigest?: string }`, `GET /api/skills/:name/files?path=`, `DELETE /api/skills/:name`. All writes: paired browser, idempotency key.
- The per-agent skill routes stay as they are. For a Score agent `POST …/skills { name }` turns on a skill of the team and never installs anything; `PATCH … { enabled }` does the same in both directions.
- `SessionContextReading.source` stays; Score answers `local_estimate`, or `provider_usage_plus_estimate` when the last call reported usage.
- `AgentSubagents.control` gives `limits` for Score agents; model and iterations null.
- `CompactFailureReason`: reuse `session_busy`, `no_session`, `compact_failed`. No new value. Raise `CONTRACT_VERSION`.

## Part D: prompt parts (`runtimes/score/prompt.ts`)
```ts
export interface SystemTexts {
  persona: string; instructions: string; workspaceRules: string
  skills: string   // 6 fills it; '' = no section
  memory: string   // 5 fills it
  helpers: string  // 8 fills it: subagentRule(...)
  room: string
}
export function buildSystem(texts: SystemTexts): string // order of design 3.1; an empty text gives no heading
```
Every caller passes `''` for the three new fields until 5, 6 and 8 land, so nothing changes in what a model gets. A snapshot test proves it: the text is equal byte for byte to the one before.

## Tests
The split (above); the migration rehearsal; `buildSystem`: **property** over random texts: order fixed, no heading without text, and no text can add a heading of another section's level at the start of the prompt (headings inside a text are pushed one level down, as R3-8 does for workspace rules; if R3-8 doesn't, report it).

## Invariants
`R4-1a`: a note or skill the database accepts is one the contract can read (PROVEN (database), with the reading test). `R4-1b`: the split changed no answer of a route (PROPERTY-TESTED by the unchanged tests; say which).

## Bugs that could come back
A value the database accepts and the code can't read (`docs/bugs/v2.md` row 31); a CHECK that later lacks a value (`fixed-bugs-4` #81: that is why skills and notes have no kind column that would grow); applied migrations never change.

## Out of scope
Any behaviour of memory, skills, rewind, compaction or helpers.

**Done when** 2, 5 and 6 compile against it and the prompt is unchanged.

**Rules:** the block at the end of `RT.R4-0-overview.md`, word for word.
