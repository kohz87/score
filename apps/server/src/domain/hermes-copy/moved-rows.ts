import type { Engine, ModelChoice } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { PlannedTexts } from './plan-texts.ts'
import { TakenSchema, type CopySources, type Taken } from './types.ts'

// What a move and the way back store about the agent itself: its profile and the row in `hermes_copies` (RT.R7-4).

/** A moment after `at`: a text with it counts as changed since the move of that moment. */
export const justAfter = (at: string, now = at): string =>
  new Date(Math.max(Date.parse(at) + 1, Date.parse(now))).toISOString()

export interface MovedProfile {
  id: string
  engine: Engine
  name: string
  role: string
  workspace: string | null
  /** For Codex null: what an earlier stay on Score had is kept. */
  model: { choice: ModelChoice; fallbacks: readonly ModelChoice[] } | null
  copyId: string
}

/** Makes the profile, or brings the one of an earlier stay up to date; always with the strictest sandbox, no network and no screen. */
export function writeMovedProfile(sqlite: DatabaseSync, next: MovedProfile, now: string): void {
  sqlite
    .prepare(
      `INSERT INTO agent_profiles (id, name, role, engine, workspace, provider_id, model, fallbacks, imported_from,
         created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, role = excluded.role, engine = excluded.engine,
         workspace = excluded.workspace, sandbox = 'docker', network = 0, screen = 0, desktop = 0,
         imported_from = excluded.imported_from, updated_at = excluded.updated_at, removed_at = NULL,
         fallbacks = CASE WHEN excluded.model IS NULL THEN fallbacks ELSE excluded.fallbacks END,
         effort = CASE WHEN excluded.model IS NULL
           OR (excluded.model = model AND excluded.provider_id = provider_id) THEN effort END,
         provider_id = coalesce(excluded.provider_id, provider_id), model = coalesce(excluded.model, model)`,
    )
    .run(
      ...[next.id, next.name, next.role, next.engine, next.workspace],
      ...[next.model?.choice.providerId ?? null, next.model?.choice.model ?? null],
      ...[JSON.stringify(next.model?.fallbacks ?? []), JSON.stringify({ copy: next.copyId }), now],
    )
}

/** `at`: the time each text was last changed by. A text that is the same keeps its revision, so an open editor stays good. */
export function writeTexts(
  sqlite: DatabaseSync,
  agentId: string,
  texts: Omit<PlannedTexts, 'role'>,
  at: (section: 'persona' | 'instructions') => string,
): void {
  for (const section of ['persona', 'instructions'] as const)
    sqlite
      .prepare(
        `INSERT INTO agent_profile_texts (agent_id, section, revision, text, updated_at) VALUES (?, ?, 1, ?, ?)
         ON CONFLICT (agent_id, section) DO UPDATE SET revision = revision + (text != excluded.text),
           text = excluded.text, updated_at = excluded.updated_at`,
      )
      .run(agentId, section, texts[section], at(section))
}

export function addMove(
  sqlite: DatabaseSync,
  move: { id: string; agentId: string; to: Engine; sources: CopySources; taken: Taken },
  now: string,
): void {
  sqlite
    .prepare(
      `INSERT INTO hermes_copies (id, agent_id, to_engine, moved_at, sources, taken) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...[move.id, move.agentId, move.to, now],
      ...[JSON.stringify(move.sources), JSON.stringify(TakenSchema.parse(move.taken))],
    )
}

const OpenRow = z
  .object({ id: z.string(), moved_at: z.string(), taken: z.string() })
  .transform((row) => ({
    id: row.id,
    movedAt: row.moved_at,
    taken: TakenSchema.parse(JSON.parse(row.taken)),
  }))

/** The move that can still be taken back; null: there is none. */
export function openMove(sqlite: DatabaseSync, agentId: string): z.infer<typeof OpenRow> | null {
  const row = sqlite
    .prepare(
      'SELECT id, moved_at, taken FROM hermes_copies WHERE agent_id = ? AND returned_at IS NULL',
    )
    .get(agentId)
  return row === undefined ? null : OpenRow.parse(row)
}
