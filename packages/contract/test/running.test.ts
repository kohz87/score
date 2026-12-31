import { expect, test } from 'vitest'
import { ChatRunningSchema, RunningItemSchema } from '../src/index.ts'

// What a sub-agent does now came later than the rest, so a page and a server of different ages meet.

const at = '2026-12-31T10:00:00.000Z'
const old = {
  ...{ runId: 'run', id: 'task', agentId: 'lead', kind: 'agent', name: 'Read the docs' },
  ...{ state: 'running', exitCode: null, startedAt: at, endedAt: null, canStop: true, only: false },
}
const sent = { ...old, step: 'Reading docs/one.md', asks: true }

test('a page from before reads what is sent now, and leaves out what it doesn’t know', () => {
  const before = RunningItemSchema.omit({ step: true, asks: true })
  const running = ChatRunningSchema.extend({ items: before.array(), over: before.array() })
  const answer = { at, turns: [], items: [sent], itemsLeft: 0, over: [] }
  expect(running.parse(answer).items).toEqual([old])
  expect(ChatRunningSchema.parse(answer).items).toEqual([sent])
})

test('from a server from before nothing is known of the step, which isn’t the same as "not begun"', () => {
  expect(RunningItemSchema.parse(old)).not.toHaveProperty('step')
  expect(RunningItemSchema.parse({ ...old, step: null })).toHaveProperty('step', null)
  expect(RunningItemSchema.safeParse({ ...old, step: 'x'.repeat(501) }).success).toBe(false)
})
