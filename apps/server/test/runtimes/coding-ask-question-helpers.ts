import type { Kept } from '../../src/runtimes/coding/asks/protected.ts'
import { judgeQuestion } from '../../src/runtimes/coding/asks/question.ts'
import type { Asking, Question } from '../../src/runtimes/coding/asks/question-types.ts'

/** A made-up computer for `judgeQuestion`: what Score keeps, one link into it, and no file with anything in it. */

export const HOME = '/home/sam'
export const kept: Kept = {
  folders: [`${HOME}/.score`, `${HOME}/.hermes`, `${HOME}/.ssh`, `${HOME}/.codex`, '/srv/desks'],
  files: [`${HOME}/.claude/.credentials*`, `${HOME}/.codex/auth*`, `${HOME}/.gemini/**`],
  settings: [`${HOME}/.claude`, `${HOME}/.claude.json`],
  home: HOME,
  real: (path) =>
    path.startsWith('/work/link') ? path.replace('/work/link', `${HOME}/.ssh`) : path,
}
export const at: Asking = { folder: '/work', kept, never: ['git push*'], contentOf: () => null }

export const judge = (tool: string, input: unknown, over: Partial<Asking> = {}) =>
  judgeQuestion({ tool, toolUseId: 'toolu_1', input }, { ...at, ...over })
export const card = (tool: string, input: unknown, over: Partial<Asking> = {}): Question => {
  const judged = judge(tool, input, over)
  if (!judged.ok) throw new Error(judged.message)
  return judged
}
/** What the agent hears when nobody is asked; null: a card. */
export const refusal = (tool: string, input: unknown, over: Partial<Asking> = {}) => {
  const judged = judge(tool, input, over)
  return judged.ok ? null : judged.message
}
