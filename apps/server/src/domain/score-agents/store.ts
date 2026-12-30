import {
  ModelChoiceSchema,
  type ModelChoice,
  type ProfileSection,
  type ProfileText,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { isReservedId } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import { oneScreen } from '../one-screen.ts'
import { endGrants } from '../../runtimes/score/grants.ts'

// Score's own agents as stored (RT-runtime.md 9): the only SQL on `agent_profiles` and `agent_profile_texts` apart from
// engines/engine-of.ts.

export interface ScoreAgentRow {
  id: string
  name: string
  role: string
  model: ModelChoice
  effort: string | null
  fallbacks: ModelChoice[]
  sandbox: 'docker' | 'local'
  network: boolean
  workspace: string | null
  /** "Screen and browser". Turning it off ends what was allowed for a browser. */
  screen: boolean
  /** A Linux desktop instead of the browser (decision 263): never both. */
  desktop: boolean
  /** "Web search". It counts while a connection for it is chosen. */
  webSearch: boolean
  createdAt: string
  updatedAt: string
}
export type NewScoreAgent = Pick<
  ScoreAgentRow,
  'id' | 'name' | 'role' | 'model' | 'effort' | 'fallbacks'
>
export type ScoreAgentPatch = Partial<
  Omit<NewScoreAgent, 'id'> &
    Pick<ScoreAgentRow, 'sandbox' | 'network' | 'workspace' | 'screen' | 'desktop' | 'webSearch'>
>

const RowSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    role: z.string(),
    provider_id: z.string(),
    model: z.string(),
    effort: z.string().nullable(),
    fallbacks: z.string(),
    sandbox: z.enum(['docker', 'local']),
    network: z.literal([0, 1]),
    workspace: z.string().nullable(),
    screen: z.literal([0, 1]),
    desktop: z.literal([0, 1]),
    web_search: z.literal([0, 1]),
    created_at: z.string(),
    updated_at: z.string(),
  })
  .transform((row): ScoreAgentRow => ({
    id: row.id,
    name: row.name,
    role: row.role,
    model: { providerId: row.provider_id, model: row.model },
    effort: row.effort,
    fallbacks: z.array(ModelChoiceSchema).parse(JSON.parse(row.fallbacks)),
    sandbox: row.sandbox,
    network: row.network === 1,
    workspace: row.workspace,
    screen: row.screen === 1,
    desktop: row.desktop === 1,
    webSearch: row.web_search === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }))
const LIVE = "SELECT * FROM agent_profiles WHERE engine = 'score' AND removed_at IS NULL"

export function getScoreAgent(sqlite: DatabaseSync, id: string): ScoreAgentRow | null {
  const row = sqlite.prepare(`${LIVE} AND id = ?`).get(id)
  return row === undefined ? null : RowSchema.parse(row)
}

export const listScoreAgents = (sqlite: DatabaseSync): ScoreAgentRow[] =>
  sqlite
    .prepare(`${LIVE} ORDER BY id`)
    .all()
    .map((row) => RowSchema.parse(row))

export function insertScoreAgent(sqlite: DatabaseSync, agent: NewScoreAgent, now: string): void {
  if (isReservedId(agent.id)) throw new Error('This id is Score’s own')
  sqlite
    .prepare(
      `INSERT INTO agent_profiles (id, name, role, engine, provider_id, model, effort, fallbacks, created_at, updated_at)
       VALUES (?, ?, ?, 'score', ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      agent.id,
      agent.name,
      agent.role,
      agent.model.providerId,
      agent.model.model,
      agent.effort,
      JSON.stringify(agent.fallbacks),
      now,
      now,
    )
}

/** Changes the given fields of a live agent; does nothing when there is none. Where it works is part of what was allowed. */
export function patchScoreAgent(
  sqlite: DatabaseSync,
  id: string,
  patch: ScoreAgentPatch,
  now: string,
): void {
  const current = getScoreAgent(sqlite, id)
  if (!current) return
  const next = { ...current, ...patch, ...oneScreen('screen', patch) }
  sqlite
    .prepare(
      `UPDATE agent_profiles SET name = ?, role = ?, provider_id = ?, model = ?, effort = ?, fallbacks = ?, sandbox = ?,
         network = ?, workspace = ?, screen = ?, desktop = ?, web_search = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(
      next.name,
      next.role,
      next.model.providerId,
      next.model.model,
      next.effort,
      JSON.stringify(next.fallbacks),
      next.sandbox,
      Number(next.network),
      next.workspace,
      Number(next.screen),
      Number(next.desktop),
      Number(next.webSearch),
      now,
      id,
    )
  if (
    (['sandbox', 'network', 'workspace'] as const).some((field) => next[field] !== current[field])
  )
    endGrants(sqlite, { agentId: id }, now)
  else if (current.screen && !next.screen) endGrants(sqlite, { agentId: id, only: 'browser' }, now)
}

const TextRowSchema = z.object({
  section: z.enum(['persona', 'instructions']),
  text: z.string(),
  revision: z.int().positive(),
})

export function profileTexts(
  sqlite: DatabaseSync,
  id: string,
): Record<ProfileSection, ProfileText> {
  const texts = {
    persona: { text: '', revision: 0 },
    instructions: { text: '', revision: 0 },
  }
  for (const value of sqlite
    .prepare('SELECT section, text, revision FROM agent_profile_texts WHERE agent_id = ?')
    .all(id)) {
    const { section, text, revision } = TextRowSchema.parse(value)
    texts[section] = { text, revision }
  }
  return texts
}

/**
 * Saves a text over the revision its author read and gives the new one. One statement compares and writes, so no save can
 * land between the two.
 */
export function saveProfileText(
  sqlite: DatabaseSync,
  id: string,
  section: ProfileSection,
  text: string,
  baseRevision: number,
  now: string,
): number {
  const { changes } =
    baseRevision === 0
      ? sqlite
          .prepare(
            `INSERT INTO agent_profile_texts (agent_id, section, revision, text, updated_at) VALUES (?, ?, 1, ?, ?)
             ON CONFLICT (agent_id, section) DO NOTHING`,
          )
          .run(id, section, text, now)
      : sqlite
          .prepare(
            `UPDATE agent_profile_texts SET revision = revision + 1, text = ?, updated_at = ?
             WHERE agent_id = ? AND section = ? AND revision = ?`,
          )
          .run(text, now, id, section, baseRevision)
  if (Number(changes) === 0)
    throw new HttpError(
      409,
      'conflict',
      'This text was changed somewhere else. Reload to see the newest version.',
      profileTexts(sqlite, id)[section],
    )
  return baseRevision + 1
}

/** The row and the texts stay: the id is taken for good and old messages keep their author. */
export function removeScoreAgent(sqlite: DatabaseSync, id: string, now: string): void {
  sqlite
    .prepare(
      `UPDATE agent_profiles SET removed_at = ?, updated_at = ?, screen = 0, desktop = 0
       WHERE id = ? AND engine = 'score' AND removed_at IS NULL`,
    )
    .run(now, now, id)
  endGrants(sqlite, { agentId: id }, now)
}
