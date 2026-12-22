import { expect, test } from 'vitest'
import { estimateTokens } from '../../src/runtimes/score/context.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { MODEL_ERROR_CODES } from '../../src/runtimes/score/types.ts'
import { answers, isSummary, longChat, summaryOf } from './compaction-helpers.ts'
import { engineSuite, rows, type Row } from './engine-helpers.ts'
import { finish, say } from './loop-helpers.ts'
import { PLAIN, type Chat } from './rewind-helpers.ts'

// Review R45 B, 3, and R4-3c on the real tables: when a summary is paid for again, and what a failed one leaves behind.

engineSuite()

const BIG = { ...PLAIN, text: 'word '.repeat(600) }
async function fill(chat: Chat, from: number, to: number) {
  for (let i = from; i <= to; i += 1) await chat.turn(`m${i}`, BIG)
}
const paid = (played: { requests: Parameters<typeof isSummary>[0][] }) =>
  played.requests.filter(isSummary).length

test('a small window with a long summary: the next one comes when enough was said again, not with each message', async () => {
  // More than 2,000 tokens by itself.
  const { chat, play, summaries, db } = longChat({
    window: 6000,
    summary: (request) => answers(`${summaryOf(request)} ${'known '.repeat(1100)}`),
    reply: () => answers('word '.repeat(300)),
  })
  await fill(chat, 1, 10)
  const costs: number[] = []
  for (let i = 0; i < 12; i += 1) costs.push(paid(await play(`p${i}`)))
  expect(costs[0]).toBeGreaterThan(0)
  expect(summaries().length).toBeGreaterThan(1)
  // What each one covers that the one before didn't: 2,000 tokens, give or take the few beside the text.
  const points = summaries().map((row) => Number(row['covers_to']))
  for (const [k, to] of points.slice(1).entries()) {
    const covered = rows(
      db,
      "SELECT parts FROM score_entries WHERE role != 'summary' AND seq > ? AND seq <= ?",
      ...[String(points[k]!), String(to)],
    )
    expect(estimateTokens(JSON.stringify(covered).length)).toBeGreaterThanOrEqual(2000)
  }
}, 30_000)

test('after a failure the next try waits for 2,000 more tokens, also after a restart', async () => {
  const { chat, play, summaries } = longChat({
    summary: (request, n) => (n === 1 ? [{ fail: 'bad_request' }] : answers(summaryOf(request))),
  })
  await fill(chat, 1, 8)
  expect(paid(await play('a'))).toBe(1)
  // Nothing is kept in memory: each of these reads it from the tables.
  for (const id of ['b', 'c', 'd']) expect(paid(await play(id))).toBe(0)
  await fill(chat, 9, 9)
  expect(paid(await play('e'))).toBe(0)
  await fill(chat, 10, 10)
  expect(paid(await play('f'))).toBeGreaterThan(0)
  expect(summaries()).toHaveLength(1)
})

test('the turn with the failed try is taken back: it counts no more', async () => {
  const { chat, play } = longChat({
    summary: (request, n) => (n === 1 ? [{ fail: 'bad_request' }] : answers(summaryOf(request))),
  })
  await fill(chat, 1, 8)
  expect(paid(await play('a'))).toBe(1)
  chat.undo('a')
  expect(paid(await play('b'))).toBeGreaterThan(0)
})

const call = { callId: 'v', name: 'shell', args: {} }
const wrong: [string, FakeStep[]][] = [
  ...MODEL_ERROR_CODES.flatMap((fail): [string, FakeStep[]][] => [
    [fail, [{ fail }]],
    [`${fail} after some text`, [say('The goal'), { fail }]],
  ]),
  ['no text', [finish()]],
  ['blank text', [say(' '), finish()]],
  ['cut by its limit', [say('The goal'), finish('length')]],
  ['refused', [say('The goal'), finish('refused')]],
  ['a tool', [say('x'), finish('tool_calls', [call])]],
  ['a broken stream', [say('x'), { cut: true }]],
  ['nothing', []],
  ['longer than what it stands for', answers('long '.repeat(4000))],
]
test.each(wrong)('R4-3c on the real tables: %s', async (_, script) => {
  const { chat, play, summaries, events, errors, calls, db } = longChat({ summary: () => script })
  await fill(chat, 1, 8)
  const read = (): Row[] => rows(db, 'SELECT * FROM score_entries ORDER BY seq')
  const before = read()
  const played = await play('a')
  expect(paid(played)).toBeGreaterThan(0)
  expect(played.run).toMatchObject({ status: 'completed', error: null })
  const after = read()
  expect(after.slice(0, before.length)).toEqual(before)
  expect(after.slice(before.length).map((row) => row['role'])).toEqual(['user', 'assistant'])
  expect([summaries(), events(), errors]).toEqual([[], [], []])
  for (const row of calls(played.runId)) expect(row['outcome']).not.toBe('started')
})
