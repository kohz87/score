import type { ModelChoice } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { insertScoreAgent, profileTexts } from '../score-agents/store.ts'

// The profile of an agent whatever engine it has now. `score-agents/store.ts` reads only the agents that are on Score's own.

const RowSchema = z
  .object({
    name: z.string(),
    role: z.string(),
    sandbox: z.enum(['docker', 'local']),
    network: z.literal([0, 1]),
    workspace: z.string().nullable(),
    screen: z.literal([0, 1]),
    desktop: z.literal([0, 1]),
  })
  .transform((row) => ({
    ...row,
    network: row.network === 1,
    screen: row.screen === 1,
    desktop: row.desktop === 1,
  }))
export type ProfileSide = z.infer<typeof RowSchema> & { text: string }

/** The one text a coding program gets: Persona, then Instructions. */
export function oneText(sqlite: DatabaseSync, agentId: string): string {
  const { persona, instructions } = profileTexts(sqlite, agentId)
  return [persona.text, instructions.text].filter((text) => text.trim() !== '').join('\n\n')
}

export function profileSide(sqlite: DatabaseSync, agentId: string): ProfileSide | null {
  const row = sqlite
    .prepare(
      'SELECT name, role, sandbox, network, workspace, screen, desktop FROM agent_profiles WHERE id = ? AND removed_at IS NULL',
    )
    .get(agentId)
  return row === undefined ? null : { ...RowSchema.parse(row), text: oneText(sqlite, agentId) }
}

/** The agent left for a coding program: the profile rests, back at its strict start. */
export function restProfile(
  sqlite: DatabaseSync,
  agentId: string,
  engine: string,
  now: string,
): void {
  sqlite
    .prepare(
      `UPDATE agent_profiles SET engine = ?, sandbox = 'docker', network = 0, screen = 0, desktop = 0, updated_at = ?
       WHERE id = ? AND removed_at IS NULL`,
    )
    .run(engine, now, agentId)
}

/**
 * The agent came to this engine: name, role, folder and model as they count now, with sandbox, network and screen at their
 * strict start. `text`: the one text, when it was changed as such.
 */
export function writeProfile(
  sqlite: DatabaseSync,
  agentId: string,
  {
    engine,
    ...next
  }: {
    engine: string
    name: string
    role: string
    workspace: string | null
    model: ModelChoice
    text: string | null
  },
  now: string,
): void {
  if (!profileSide(sqlite, agentId))
    insertScoreAgent(sqlite, { id: agentId, ...next, effort: null, fallbacks: [] }, now)
  // The model can't be its own fallback.
  sqlite
    .prepare(
      `UPDATE agent_profiles SET name = ?1, role = ?2, workspace = ?3, provider_id = ?4, model = ?5, updated_at = ?6,
         engine = ?8, sandbox = 'docker', network = 0, screen = 0, desktop = 0,
         fallbacks = (SELECT json_group_array(json(value)) FROM json_each(fallbacks)
                      WHERE json_extract(value, '$.providerId') != ?4 OR json_extract(value, '$.model') != ?5)
       WHERE id = ?7 AND removed_at IS NULL`,
    )
    .run(
      next.name,
      next.role,
      next.workspace,
      next.model.providerId,
      next.model.model,
      now,
      agentId,
      engine,
    )
  if (next.text === null) return
  // Two sections can't be told apart in one text, so all of it is Instructions. The revision goes up: an open editor of the
  // old text gets a conflict.
  for (const [section, text] of [
    ['persona', ''],
    ['instructions', next.text],
  ] as const)
    sqlite
      .prepare(
        `INSERT INTO agent_profile_texts (agent_id, section, revision, text, updated_at) VALUES (?, ?, 1, ?, ?)
         ON CONFLICT (agent_id, section) DO UPDATE SET revision = revision + 1, text = excluded.text,
           updated_at = excluded.updated_at WHERE text != excluded.text`,
      )
      .run(agentId, section, text, now)
}

/** The agent was removed on the coding program's side: a live profile left behind would keep its ID in the team. */
export function removeProfile(sqlite: DatabaseSync, agentId: string, now: string): void {
  sqlite
    .prepare(
      'UPDATE agent_profiles SET removed_at = ?1, updated_at = ?1, screen = 0, desktop = 0 WHERE id = ?2 AND removed_at IS NULL',
    )
    .run(now, agentId)
}
