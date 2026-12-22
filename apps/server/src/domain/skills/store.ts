import type { SkillItem, TeamSkill, TeamSkillFile } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import { redactKeys } from '../../redact-keys.ts'
import { promptLine } from '../../visible-text.ts'
import { listScoreAgents } from '../score-agents/store.ts'
import type { ParsedSkill } from './parse.ts'

// The team's skills as stored: the only SQL on `score_skills`, `score_skill_files` and `score_skill_agents`.

export const TEAM_SKILLS_MAX = 100
export const AGENT_SKILLS_MAX = 40

const SkillRow = z.object({ description: z.string(), digest: z.string(), updated_at: z.string() })
const FileRow = z.object({ path: z.string(), bytes: z.int() })
const Name = z.object({ name: z.string() }).transform((row) => row.name)

const full = (message: string) => new HttpError(422, 'bad_request', message)
const names = (rows: readonly unknown[]) => rows.map((row) => Name.parse(row))

export function getSkill(
  sqlite: DatabaseSync,
  name: string,
  live = new Set(listScoreAgents(sqlite).map(({ id }) => id)),
): TeamSkill | null {
  const row = sqlite.prepare('SELECT * FROM score_skills WHERE name = ?').get(name)
  if (row === undefined) return null
  const { description, digest, updated_at: updatedAt } = SkillRow.parse(row)
  const files = sqlite
    .prepare(
      'SELECT path, octet_length(text) AS bytes FROM score_skill_files WHERE skill = ? ORDER BY path',
    )
    .all(name)
    .map((file) => FileRow.parse(file))
  // An agent that went to another engine keeps its row and gets the skill back with this one.
  const agents = names(
    sqlite
      .prepare('SELECT agent_id AS name FROM score_skill_agents WHERE skill = ? ORDER BY agent_id')
      .all(name),
  ).filter((id) => live.has(id))
  return { name, description, digest, files, agents, updatedAt }
}

const allNames = (sqlite: DatabaseSync) =>
  names(sqlite.prepare('SELECT name FROM score_skills ORDER BY name').all())

export function listSkills(sqlite: DatabaseSync): TeamSkill[] {
  const live = new Set(listScoreAgents(sqlite).map(({ id }) => id))
  return allNames(sqlite).map((name) => getSkill(sqlite, name, live)!)
}

/**
 * Saves all files of a skill over the ones its author read; `baseDigest` stands for those, and a new skill has none. The
 * agents that have it keep it. Call it in a transaction.
 */
export function putSkill(
  sqlite: DatabaseSync,
  { name, description, digest, files }: ParsedSkill,
  baseDigest: string | undefined,
  now: string,
): TeamSkill {
  const current = getSkill(sqlite, name)
  if (current?.digest !== baseDigest)
    throw new HttpError(
      409,
      'conflict',
      !current
        ? 'This skill was removed meanwhile. Add it again as a new one.'
        : baseDigest === undefined
          ? 'The team already has a skill with this name.'
          : 'This skill was changed somewhere else. Reload to see the newest version.',
    )
  if (!current && allNames(sqlite).length >= TEAM_SKILLS_MAX)
    throw full(`The team has ${TEAM_SKILLS_MAX} skills already. Remove one first.`)
  sqlite
    .prepare(
      `INSERT INTO score_skills (name, description, digest, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (name) DO UPDATE SET description = excluded.description, digest = excluded.digest,
         updated_at = excluded.updated_at`,
    )
    .run(name, description, digest, now, now)
  sqlite.prepare('DELETE FROM score_skill_files WHERE skill = ?').run(name)
  const insert = sqlite.prepare(
    'INSERT INTO score_skill_files (skill, path, text) VALUES (?, ?, ?)',
  )
  for (const { path, text } of files) insert.run(name, path, text)
  return getSkill(sqlite, name)!
}

/** Every agent loses it. False: there was none. */
export const removeSkill = (sqlite: DatabaseSync, name: string): boolean =>
  Number(sqlite.prepare('DELETE FROM score_skills WHERE name = ?').run(name).changes) > 0

export function skillFile(sqlite: DatabaseSync, name: string, path: string): TeamSkillFile | null {
  const row = sqlite
    .prepare('SELECT text FROM score_skill_files WHERE skill = ? AND path = ?')
    .get(name, path)
  return row === undefined ? null : { path, ...z.object({ text: z.string() }).parse(row) }
}

/** The skills this agent has now. */
export const skillNamesOf = (sqlite: DatabaseSync, agentId: string): string[] =>
  names(
    sqlite
      .prepare('SELECT skill AS name FROM score_skill_agents WHERE agent_id = ? ORDER BY skill')
      .all(agentId),
  )

/** The team's skills as the agent's page shows them. */
export function skillItemsOf(sqlite: DatabaseSync, agentId: string): SkillItem[] {
  const has = new Set(skillNamesOf(sqlite, agentId))
  return allNames(sqlite).map((name) => ({ name, enabled: has.has(name) }))
}

/** Only for an agent of Score's own. Call it in a transaction. */
export function setSkillFor(
  sqlite: DatabaseSync,
  agentId: string,
  name: string,
  on: boolean,
  now: string,
): void {
  if (!allNames(sqlite).includes(name))
    throw new HttpError(404, 'not_found', 'Add this skill to the team first.')
  if (!on) {
    sqlite
      .prepare('DELETE FROM score_skill_agents WHERE skill = ? AND agent_id = ?')
      .run(name, agentId)
    return
  }
  const has = skillNamesOf(sqlite, agentId)
  if (has.includes(name)) return
  if (has.length >= AGENT_SKILLS_MAX)
    throw full(`An agent has at most ${AGENT_SKILLS_MAX} skills. Turn one off first.`)
  sqlite
    .prepare('INSERT INTO score_skill_agents (skill, agent_id, created_at) VALUES (?, ?, ?)')
    .run(name, agentId, now)
}

/** For an agent that is removed from the team: nobody who gets its id later may have its skills. */
export function removeAllTicks(sqlite: DatabaseSync, agentId: string): void {
  sqlite.prepare('DELETE FROM score_skill_agents WHERE agent_id = ?').run(agentId)
}

/** What the prompt says of the agent's skills: one line for each, and nothing of their text. Empty when it has none. */
export function skillsSection(sqlite: DatabaseSync, agentId: string): string {
  const lines = skillNamesOf(sqlite, agentId).map((name) => {
    const { description } = z
      .object({ description: z.string() })
      .parse(sqlite.prepare('SELECT description FROM score_skills WHERE name = ?').get(name))
    return `- ${name}: ${redactKeys(promptLine(description))}`
  })
  return lines.length === 0
    ? ''
    : ['Skills you can load with load_skill when a task fits:', ...lines].join('\n')
}
