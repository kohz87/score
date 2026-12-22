# RT.R7-1 - Foundation: migration, contract, types

Read `RT.R7-0-overview.md` first. **Written by the lead. Size 1.5 h. Review: full** (stored data). Starts after R6 and RT.M. Paths are under `apps/server/src/`.

## Part A: the migration (next free number)
`agent_profiles.engine` allows only `score` and `codex` (0116). A moved agent that goes back needs a third value, or its texts would have to be thrown away.
- Rebuild `agent_profiles` with `CHECK (engine IN ('score', 'codex', 'hermes'))`, every other column, check, index and foreign key as they are on that day (R6-1's `screen` too). SQLite can't change a CHECK in place; follow the way of the latest rebuild in `migrations/`, foreign keys of `agent_profile_texts` included.
- **What a row means now:** a row that isn't removed decides the engine; a row with `hermes` is an agent that has gone back; **no row** still means Hermes, as today, until task 11. Invariant R2-1k said that a removed row holds an id which Hermes may have too: `engines/engine-of.ts` is the one place that reads it. Go through every other `SELECT` on `agent_profiles` and list what each does with `hermes`.
```sql
CREATE TABLE hermes_copies ( -- one row per agent and move
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, to_engine TEXT NOT NULL CHECK (to_engine IN ('score', 'codex')),
  moved_at TEXT NOT NULL, returned_at TEXT,
  sources TEXT NOT NULL CHECK (json_valid(sources)), -- [{ part, digest, bytes }]: what was read, no text
  taken TEXT NOT NULL CHECK (json_valid(taken))      -- ids of the notes, skills, jobs and tasks this move made
) STRICT;
CREATE UNIQUE INDEX hermes_copies_open ON hermes_copies(agent_id) WHERE returned_at IS NULL;
```
`agent_profiles.imported_from` holds only `{ "copy": "<id>" }`.

## Part B: contract (doc first, then `packages/contract`)
`engine-change.ts` (R3-13): `from` may be `hermes`, `to` may be `hermes` only for an agent with an open row in `hermes_copies`. New:
```ts
CopyPart = 'role' | 'persona' | 'instructions' | 'model' | 'notes' | 'skills' | 'jobs' | 'tasks' | 'approvals' | 'tools' | 'channels' | 'sessions'
CopyItem = { id: string; label: string; text: string | null; bytes: number; result: 'copied' | 'changed' | 'left'; why: string | null }
HermesCopyPreview = {
  agentId; to: 'score' | 'codex'; digest: string          // of everything read; the move sends it back
  parts: { part: CopyPart; items: CopyItem[] }[]
  blockers: EngineChangePreview['blockers']                // plus kind 'hermes_job'
  first: { why: string; command: string }[]                // what the person does in Hermes, as text to copy
  model: { suggested: ModelChoice | null; signIn: 'key' | 'chatgpt' | 'other' }
}
HermesCopyRequest = { digest; to; model: ModelChoice | null; notes: string[]; skills: string[]; jobs: string[]; tasks: string[] } // ids that are ticked
```
Routes: `GET /api/agents/:id/hermes-copy?to=score`, `POST /api/agents/:id/hermes-copy`. Back: `PUT /api/agents/:id/engine` with `hermes`. `GET /api/settings/hermes-left`: the agents still on Hermes, the last move, for the gate.
Errors with their sentences: `copy_changed` 409 "Something changed in Hermes since you looked. Look again."; `engine_change_blocked`, `agent_busy` as in R3-13.

## Part C: types (`domain/hermes-copy/types.ts`)
```ts
export interface HermesSource { // everything the copy may know of Hermes; no member writes
  texts(id: string): Promise<{ role: string; soul: string | null; agents: string | null }>
  model(id: string): Promise<{ provider: string; model: string; fallbacks: ModelRef[]; signIn: 'key' | 'chatgpt' | 'other' } | null>
  notes(id: string): Promise<{ about: 'work' | 'person'; text: string }[]>
  skills(id: string): Promise<{ name: string; builtin: boolean; files: { path: string; text: string }[]; left: { path: string; why: string }[] }[]>
  jobs(id: string): Promise<HermesJob[]>; tasks(id: string): Promise<HermesTask[]>
  extras(id: string): Promise<{ approvals: string[]; tools: string[]; channels: string[]; outsideSessions: number; gateway: 'on' | 'off' | 'unknown' }>
}
export interface CopiedWork { copy(tx: DatabaseSync, move: CopyMove): { jobs: string[]; tasks: string[] }; undo(tx: DatabaseSync, taken): string[] }
```
`HermesJob` and `HermesTask` hold exactly the fields task 5 uses, plus `left: string[]`: names of fields that are set and can't be copied.
For 8: `EnginePort` gets its definition in `engines/port.ts` as a type of its own (today it is derived from Hermes' port) with the same members, and `HermesPort` is checked against it. No member changes in this task.

## Tests
- The whole chain of migrations on an empty and a used database: every profile, text and `imported_from` as before; `foreign_key_check` empty; a bad row per CHECK; two open rows for one agent are refused.
- `engineOf` over all combinations (no row, each engine, removed or not, a `coding_agents` row or not): **exhaustive**, against a table by hand.
- Schemas; an older tab reads the engine answer.

## Invariants
`R7-1a`: an agent has at most one open move (PROVEN (database)). `R7-1b`: what the copy gets of Hermes has no member that writes (PROVEN (types); this is 13 #25). `R7-1c`: the engine of every combination of rows is defined (PROVEN (exhaustive)).

## Bugs that could come back
A CHECK that lacks a value the code writes (`fixed-bugs-4` #81); ids shared by two engines (`docs/bugs/v2.md` rows 31 and 32).

## Out of scope
Any reading of Hermes, any removal.

**Done when** 2-6 and 8 compile against it.

**Rules:** the block at the end of `RT.R7-0-overview.md`, word for word.
