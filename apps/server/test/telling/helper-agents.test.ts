import { expect, test } from 'vitest'
import { TELL } from '../../src/mcp/handlers/tell.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { ownWorld, permission } from '../score/own-tools-helpers.ts'

// Decision 231: a helper of an agent speaks to its agent, never to the person, also when its agent may write to them.

engineSuite()

async function withPhone() {
  const w = await ownWorld()
  const asked: string[] = []
  w.handlers.phone = {
    assertMay: (_, agentId) => void asked.push(agentId),
    put: () => ({ put: 'new', id: 'x' }),
    settled: async () => 'sent',
    foldersOf: async () => [],
  }
  const call = (over: object, more: object = {}) =>
    w.runner.run(permission(TELL, { text: 'Hello', ...more }, over), new AbortController().signal)
  return { asked, call }
}

test('a helper has no way to the person’s phone', async () => {
  const { asked, call } = await withPhone()
  expect(await call({ helperId: 'sa_1' })).toMatchObject({ state: 'error' })
  expect(asked).toEqual([])
  // The agent itself gets as far as the question whether it may.
  await call({})
  expect(asked).toEqual(['builder'])
})

test('a call that names a recipient is refused before anything looks at it', async () => {
  const { asked, call } = await withPhone()
  for (const more of [{ to: 'Kim' }, { chat_id: 4712 }, { roomId: 'plans' }])
    expect(await call({}, more)).toMatchObject({ state: 'error' })
  expect(asked).toEqual([])
})
