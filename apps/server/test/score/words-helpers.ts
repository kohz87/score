import { expect } from 'vitest'
import type { StartFacts } from '../../src/domain/score-tasks/runner.ts'
import { taskWorld, type TaskWorld } from './tasks-at-work-helpers.ts'

/** What the newest opening told the agent. */
export const told = (w: TaskWorld): string => {
  const row = w.db.sqlite
    .prepare("SELECT parts FROM messages WHERE author_kind = 'you' ORDER BY rowid DESC LIMIT 1")
    .get()!
  return (JSON.parse(String(row['parts'])) as { text: string }[])[0]!.text
}
/** Whether its agent can start, or lacks something that only a person can give it. */
export const can = (w: TaskWorld, yes: boolean): void => {
  ;(w.facts as { mayStart: StartFacts['mayStart'] }).mayStart = () =>
    yes ? null : 'It has no key.'
}
/** A task whose first try has ended with a result or a question. */
export async function wordsTask(how: 'finish' | 'block') {
  const w = taskWorld()
  const { id } = w.create({ roomId: 'team' })
  await w.wake()
  const [turn] = w.dispatch()
  w.say(turn!, how, how === 'finish' ? 'Here it is.' : 'Which month?', how === 'block' ? { question: true } : {}) // prettier-ignore
  w.end(turn!)
  await w.wake()
  expect(w.status(id)).toBe(how === 'finish' ? 'done' : 'blocked')
  return { w, id }
}
