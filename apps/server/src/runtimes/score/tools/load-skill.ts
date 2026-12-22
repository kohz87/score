import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../../../db/index.ts'
import { redactKeys } from '../../../redact-keys.ts'
import { SKILL_FILE, skillBody } from '../../../domain/skills/parse.ts'
import { getSkill, skillFile, skillNamesOf } from '../../../domain/skills/store.ts'
import type { OwnTool } from '../tool-specs.ts'
import { take } from './allowed.ts'
import { TURN_STOPPED } from './ask-person.ts'
import { checkedArguments, parametersOf } from './checked-arguments.ts'
import type { GateFacts } from './gate-rules.ts'
import { RESULT_MAX_BYTES } from './limits.ts'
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
  offset: z
    .int()
    .min(0)
    .describe('Where to go on in a file that came in parts: the number its last part gave you.')
    .optional(),
})
const SPEC: OwnTool = {
  name: LOAD_SKILL,
  description:
    'Loads one of your skills: know-how a person of the team wrote down. Load it before you begin a task it fits. ' +
    'It says which other files it has; load one of those only when you need it.',
  parameters: parametersOf(INPUT),
}

/** Room for the sentence after a part, and for what `toolText` might add to it. */
const NOTE_BYTES = 400

/** The text from `offset` on, as much as fits into `room` bytes: up to the end of a line if there is one in its second half. */
function partOf(text: string, offset: number, room: number): { part: string; next: number | null } {
  // Never the second half of a character, whatever number the model made up.
  const from = /[\uDC00-\uDFFF]/.test(text.charAt(offset)) ? offset - 1 : offset
  const rest = Buffer.from(text.slice(from))
  if (rest.length <= room) return { part: text.slice(from), next: null }
  let end = room
  while ((rest[end]! & 0xc0) === 0x80) end -= 1
  const fits = rest.toString('utf8', 0, end)
  const line = fits.lastIndexOf('\n') + 1
  const part = line > fits.length / 2 ? fits.slice(0, line) : fits
  return { part, next: from + part.length }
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
      const { name, file, offset = 0 } = checked.args
      return deps.db.read((sqlite) => {
        // As it is now: the person may have taken the skill away since the turn began.
        const skill = skillNamesOf(sqlite, allowed.agentId).includes(name)
          ? getSkill(sqlite, name)
          : null
        if (!skill) return answer('error', 'You don’t have this skill.')
        const found = skillFile(sqlite, name, file ?? SKILL_FILE)
        if (!found) return answer('error', 'This skill has no such file.')
        // Without its keys first: one that was cut in two can't be found any more.
        const text = redactKeys(file === undefined ? skillBody(found.text) : found.text)
        if (offset > 0 && offset >= text.length)
          return answer('error', `This file ends at ${text.length}.`)
        const from = `Skill ${name}, written by a person of this team.${file === undefined ? '' : ` File ${file}:`}\n\n`
        const others = file === undefined && offset === 0 ? skill.files : []
        const list = others
          .filter(({ path }) => path !== SKILL_FILE)
          .map(({ path }) => `\n- ${path}`)
          .join('')
        const after = list && `\n\nOther files of this skill, for \`file\`:${list}`
        const room = RESULT_MAX_BYTES - Buffer.byteLength(from + after) - NOTE_BYTES
        const { part, next } = partOf(text, offset, room)
        const more =
          next === null
            ? ''
            : `\n\n[This is not all: it goes on at ${next} of ${text.length}. Load it again with \`offset\` ${next} before you go by it.]`
        return answer('ok', `${from}${part}${more}${after}`)
      })
    },
  }
}
