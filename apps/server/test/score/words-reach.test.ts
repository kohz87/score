import { expect, test } from 'vitest'
import { stopTask } from '../../src/domain/score-tasks/stop.ts'
import { can, told, wordsTask } from './words-helpers.ts'

// Words that the person says with a press reach the agent, also when it can't start at once (review of the app branch, 1).

for (const [action, how] of [
  ['restart', 'finish'],
  ['request_changes', 'finish'],
  ['answer', 'block'],
] as const)
  test(`${action}: its words wait for the try that really begins`, async () => {
    const { w, id } = await wordsTask(how)
    can(w, false)
    w.act(id, action, 'Only of last month.')
    await w.wake()
    expect(w.status(id)).toBe('blocked')
    can(w, true)
    w.act(id, 'unblock')
    await w.wake()
    expect(w.status(id)).toBe('running')
    expect(told(w)).toContain('Only of last month.')
    if (action === 'answer') expect(told(w)).toContain('You asked:')
    await w.close()
  })

test('stopped before its turn began, twice: nobody has heard the words, so the next try tells them', async () => {
  const { w, id } = await wordsTask('finish')
  w.act(id, 'restart', 'Only of last month.')
  for (let n = 0; n < 2; n++) {
    await w.wake()
    expect(w.status(id)).toBe('running')
    w.db.tx((sqlite) => stopTask(sqlite, id, w.tick()))
    await w.wake()
    expect(w.status(id)).toBe('todo')
    w.act(id, 'start')
  }
  await w.wake()
  expect(told(w).split('Only of last month.')).toHaveLength(2)
  await w.close()
})
