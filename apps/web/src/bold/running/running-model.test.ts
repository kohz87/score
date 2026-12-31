import type { ChatRunning, RunningItem, RunningTurn } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { countOf, forWords, keyOf, rowsOf, stateWord, turnNow } from './running-model.ts'

const AT = '2026-10-24T09:00:00.000Z'
const item = (over: Partial<RunningItem> = {}): RunningItem => ({
  ...{ runId: 'run', id: 'a', agentId: 'lead', kind: 'command', name: 'pnpm test' },
  ...{ state: 'running', exitCode: null, startedAt: AT, endedAt: null, canStop: true, only: false },
  ...over,
})
const turn = (over: Partial<RunningTurn> = {}): RunningTurn => ({
  ...{ runId: 'run', state: 'working', now: null, steps: [], stepsLeft: 0 },
  ...{ agentId: 'lead', roomId: 'room', messageId: 'm', startedAt: AT },
  ...over,
})

test('times are said as a person would', () => {
  const minutes = (n: number) => forWords(n * 60_000)
  expect([0, 1, 13, 60, 101, 1440, 1500, 2885].map(minutes)).toEqual([
    ...['under 1 min', '1 min', '13 min', '1 h', '1 h 41 min', '1 day', '1 day 1 h', '2 days'],
  ])
  // A clock that is behind never gives a time below nothing.
  expect(forWords(-5)).toBe('under 1 min')
})

test('the button counts what failed first, then commands, then sub-agents', () => {
  const words = (...items: RunningItem[]) => countOf(items)?.filter(Boolean).join(' ') ?? null
  const agent = item({ id: 'b', kind: 'agent' })
  const failed = item({ id: 'c', state: 'failed' })
  expect(words()).toBeNull()
  expect(words(item())).toBe('1 command running')
  expect(words(item(), item({ id: 'd' }))).toBe('2 commands running')
  expect(words(item(), item({ id: 'd' }), agent)).toBe('3 running')
  expect(words(agent)).toBe('1 sub-agent running')
  expect(words(item(), agent, failed)).toBe('1 command failed')
  expect(words({ ...agent, state: 'failed' }, failed)).toBe('2 failed')
})

test('each line once, the oldest first, and done only while somebody saw it run', () => {
  const some = fc.uniqueArray(
    fc.record({
      id: fc.nat(20).map(String),
      state: fc.constantFrom('running', 'done', 'failed', 'stopped' as const),
      n: fc.nat(50),
    }),
    { selector: ({ id }) => id },
  )
  fc.assert(
    fc.property(some, fc.array(fc.nat(20).map(String)), (all, saw) => {
      const made = all.map(({ id, state, n }) =>
        item({ id, state, startedAt: new Date(Date.UTC(2026, 0, 1) + n).toISOString() }),
      )
      const just = new Set(saw.map((id) => keyOf(item({ id }))))
      const running: Pick<ChatRunning, 'items' | 'over'> = {
        items: made.filter(({ state }) => state === 'running' || state === 'failed'),
        over: made.filter(({ state }) => state !== 'running'),
      }
      const rows = rowsOf(running, just)
      expect(new Set(rows.map(keyOf)).size).toBe(rows.length)
      expect(rows.map((one) => one.startedAt)).toEqual(rows.map((one) => one.startedAt).sort())
      for (const one of made)
        expect(rows.includes(one)).toBe(
          running.items.includes(one) || (one.state === 'done' && just.has(keyOf(one))),
        )
    }),
  )
})

test('the line says what the agent does, or what it waits for', () => {
  const now = (words: string | null, more: Partial<RunningTurn> = {}) =>
    turnNow(turn({ now: words, ...more }), [])
  expect(now('Bash: pnpm test')).toBe('Runs pnpm test')
  expect(now('Read: list.ts')).toBe('Reads list.ts')
  expect(now('memory: Remembers: Uses tabs')).toBe('Remembers: Uses tabs')
  expect(now('Bash: Count the orders', { nowSaid: true })).toBe('Count the orders')
  // Of a tool without a word, also one with a name that every object has, only the name.
  expect(now('constructor: x')).toBe('Uses constructor')
  expect(now('Think')).toBe('Think')
  expect(now(null)).toBe('Works')
  const steps: RunningTurn['steps'] = [
    { id: '1', text: 'Look', state: 'done' },
    { id: '2', text: 'Write the test', state: 'doing' },
  ]
  expect(now(null, { steps })).toBe('Write the test')
  expect(now('Bash: x', { state: 'asking' })).toBe('Waits for your answer')
  const waits = turn({ state: 'waiting' })
  expect(turnNow(waits, [item({ only: true })])).toBe('Waits for pnpm test to end')
  expect(turnNow(waits, [item(), item({ id: 'b' })])).toBe('Waits for what runs in the background')
  expect(turnNow(waits, [item({ runId: 'other' })])).toBe('Works')
  expect(stateWord(item({ only: true }))).toBe('Only this keeps the turn open')
})
