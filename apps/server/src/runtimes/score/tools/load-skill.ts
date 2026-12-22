import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../../../db/index.ts'
import { SKILL_FILE, skillBody } from '../../../domain/skills/parse.ts'
import { getSkill, skillFile, skillNamesOf } from '../../../domain/skills/store.ts'
import type { OwnTool } from '../tool-specs.ts'
import { take } from './allowed.ts'
import { TURN_STOPPED } from './ask-person.ts'
import { checkedArguments, parametersOf } from './checked-arguments.ts'
import type { GateFacts } from './gate-rules.ts'
import type { ToolResult, ToolRunner } from './types.ts'

// The text of a skill, when the agent asks for it. A person of the team wrote it, so it may tell the agent what to do; it gives
// no right: the gate never reads it, and a script in it is text until the agent runs it like any other command.

export const LOAD_SKILL = 'load_skill'

const INPUT = z.strictObject({
  name: z.string().describe('The name of the skill, from your list of skills.'),
  file: z
    .string()
    .describe('One of the other files of the skill. Without it you get the skill itself.')
    .optional(),
})
const SPEC: OwnTool = {
  name: LOAD_SKILL,
  description:
    'Loads one of your skills: know-how a person of the team wrote down. Load it before you begin a task it fits. ' +
    'It says which other files it has; load one of those only when you need it.',
  parameters: parametersOf(INPUT),
}

/** For the gate; null: not this tool. */
export const loadSkillRight = (
  sqlite: DatabaseSync,
  agentId: string,
  name: string,
): GateFacts['own'] => {
  if (name !== LOAD_SKILL) return null
  return skillNamesOf(sqlite, agentId).length > 0 ? 'allowed' : 'not_allowed'
}

/** Nothing for an agent without a skill. */
export const loadSkillSpecs = (
  sqlite: DatabaseSync,
  { agentId }: { agentId: string },
): OwnTool[] => (loadSkillRight(sqlite, agentId, LOAD_SKILL) === 'allowed' ? [SPEC] : [])

export function createLoadSkillTool(deps: {
  db: ScoreDb
  /** `toolText` with the keys to remove. */
  toolText(this: void, bytes: Buffer): string
}): ToolRunner {
  const answer = (state: ToolResult['state'], text: string): ToolResult => ({
    state,
    text: deps.toolText(Buffer.from(text)),
  })
  return {
    async run(allowed, signal) {
      const call = take(allowed)
      if (call.tool !== 'own' || call.name !== LOAD_SKILL)
        throw new Error('This runner is for load_skill only')
      const checked = checkedArguments(INPUT, call.args)
      if (!checked.ok) return answer('error', checked.text)
      if (signal.aborted) return answer('error', TURN_STOPPED)
      const { name, file } = checked.args
      return deps.db.read((sqlite) => {
        // As it is now: the person may have taken the skill away since the turn began.
        const skill = skillNamesOf(sqlite, allowed.agentId).includes(name)
          ? getSkill(sqlite, name)
          : null
        if (!skill) return answer('error', 'You don’t have this skill.')
        const found = skillFile(sqlite, name, file ?? SKILL_FILE)
        if (!found) return answer('error', 'This skill has no such file.')
        const from = `Skill ${name}, written by a person of this team.`
        if (file !== undefined) return answer('ok', `${from} File ${file}:\n\n${found.text}`)
        const others = skill.files.filter(({ path }) => path !== SKILL_FILE)
        const list = others.map(({ path }) => `- ${path}`).join('\n')
        return answer(
          'ok',
          `${from}\n\n${skillBody(found.text)}${list && `\n\nOther files of this skill, for \`file\`:\n${list}`}`,
        )
      })
    },
  }
}
