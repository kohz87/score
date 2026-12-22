import type { TeamSkill, TeamSkillFile } from '@score/contract'
import type { ScoreDb } from '../../src/db/index.ts'
import { parseSkill } from '../../src/domain/skills/parse.ts'
import { putSkill, setSkillFor } from '../../src/domain/skills/store.ts'
import { HttpError } from '../../src/errors.ts'
import { AT } from '../score/engine-helpers.ts'

// Skills made up for these tests.

/** A `SKILL.md` whose values are quoted, so that YAML gives them back as they are. */
export const main = (name: string, description = 'Use it for release notes.', body = 'Be brief.') =>
  `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n${body}`
export const skillFiles = (name: string, body?: string, ...others: [string, string][]) => [
  { path: 'SKILL.md', text: main(name, undefined, body) },
  ...others.map(([path, text]) => ({ path, text })),
]
export function parsed(files: readonly TeamSkillFile[]) {
  const skill = parseSkill(files)
  if (!skill.ok) throw new Error(skill.text)
  return skill
}
export const refusalOf = (files: readonly TeamSkillFile[], folder?: string) => {
  const skill = parseSkill(files, folder)
  return skill.ok ? null : skill.text
}
export const save = (db: ScoreDb, files: readonly TeamSkillFile[], base?: string): TeamSkill =>
  db.tx((sqlite) => putSkill(sqlite, parsed(files), base, AT))
export const tick = (db: ScoreDb, agentId: string, name: string, on = true) =>
  db.tx((sqlite) => setSkillFor(sqlite, agentId, name, on, AT))
export const statusOf = (run: () => unknown): number | null => {
  try {
    run()
    return null
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    return error.status
  }
}
