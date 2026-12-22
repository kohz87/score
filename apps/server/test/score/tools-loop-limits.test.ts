import { expect, test } from 'vitest'
import { sentenceOf } from '../../src/runtimes/score/sentences.ts'
import { chatTexts, engineSuite, rows, runRow } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import { checkSeen, nothingOpen, shell, step, toolsWorld } from './tools-loop-helpers.ts'

engineSuite()

/** The texts of the results in the newest request. */
const resultsIn = (world: ReturnType<typeof toolsWorld>): string[] =>
  world.provider.requests
    .at(-1)!
    .messages.at(-1)!
    .parts.map((part) => (part.kind === 'tool_result' ? part.text : `no result: ${part.kind}`))

test('50 model calls: the 50th may still answer', async () => {
  const world = toolsWorld({ script: (n) => (n < 50 ? step('', shell(`ls ${n}`)) : step('Done.')) })
  const runId = await world.start()
  await world.over(runId)
  expect([world.status(runId), world.starts().length]).toEqual(['completed', 49])
  expect(chatTexts(world.db, runId)).toEqual(['Done.'])
  checkSeen(world.seen, world.wrong)
}, 20_000)

test('a 50th call that asks for more ends the turn: nothing of it runs, and there is no 51st', async () => {
  const world = toolsWorld({ script: (n) => step('', shell(`ls ${n}`)) })
  const runId = await world.start()
  await world.over(runId)
  expect([world.provider.requests.length, world.starts().length]).toEqual([50, 49])
  expect(runRow(world.db, runId)).toMatchObject({
    status: 'failed',
    error: sentenceOf('step_limit'),
  })
  nothingOpen(world.db)
}, 20_000)

test('16 calls of a step run; the 17th is told that it did not', async () => {
  const calls = Array.from({ length: 17 }, (_, i) => shell(`ls ${i + 1}`))
  const world = toolsWorld({ script: (n) => (n === 1 ? step('', ...calls) : step('Done.')) })
  const runId = await world.start()
  await world.over(runId)
  expect(world.starts()).toHaveLength(16)
  const results = resultsIn(world)
  expect(results).toHaveLength(17)
  expect(results[15]).toBe('did ls 16')
  expect(results[16]).toBe("Only 16 calls fit in one step. This one didn't run.")
  expect(rows(world.db, 'SELECT max(call) AS last FROM score_tool_runs')).toEqual([{ last: 16 }])
})

test('three times "no" in a row ends the turn, and the fourth is never asked', async () => {
  const calls = ['a', 'b', 'c', 'd'].map((name) => shell(`rm -rf ${name}`))
  const world = toolsWorld({ script: () => step('', ...calls) })
  const runId = await world.start()
  for (let i = 0; i < 3; i += 1) await world.answer(runId, 'deny')
  await world.over(runId)
  expect(runRow(world.db, runId)).toMatchObject({
    status: 'failed',
    error: sentenceOf('not_allowed'),
  })
  expect(rows(world.db, 'SELECT 1 FROM approvals')).toHaveLength(3)
  expect(world.starts()).toEqual([])
})

test('a "yes" between two "no" begins the count again, and an answer that never came is nobody\'s "no"', async () => {
  const calls = ['a', 'b', 'c', 'd', 'e'].map((name) => shell(`rm -rf ${name}`))
  const world = toolsWorld({ script: (n) => (n === 1 ? step('', ...calls) : step('Done.')) })
  const runId = await world.start()
  for (const choice of ['deny', 'deny', 'once', 'deny'] as const) await world.answer(runId, choice)
  await world.until(() => world.pending().length === 1)
  world.clock.time += 3_600_001
  await world.gate.falseWake(String(world.pending()[0]!['id']))
  await world.over(runId)
  expect([world.status(runId), world.starts()]).toEqual(['completed', ['rm -rf c']])
  expect(resultsIn(world).at(-1)).toBe("Nobody answered within an hour, so this wasn't allowed.")
})

test('waiting for the person uses up none of the 30 minutes, and working does', async () => {
  const calls = ['rm -rf a', 'rm -rf b', 'hang'].map((command) => shell(command))
  const world = toolsWorld({ script: () => step('', ...calls) })
  const runId = await world.start()
  for (let i = 1; i <= 2; i += 1) {
    await world.until(() => world.pending().length === 1)
    // The card is there a moment before the turn's time stands still.
    await tick(2)
    world.clock.time += 50 * 60_000
    await world.answer(runId, 'once')
    await world.until(() => world.starts().length >= i)
  }
  await world.until(() => world.starts().length === 3)
  const before = world.clock.time
  while (!world.isOver(runId) && world.clock.step()) await tick(4)
  await world.over(runId)
  expect(world.clock.time - before).toBe(30 * 60_000)
  expect(runRow(world.db, runId)).toMatchObject({
    status: 'failed',
    error: sentenceOf('turn_timeout'),
  })
  nothingOpen(world.db)
})

test('the steps of a turn are one reply, in the chat and for the next turn', async () => {
  const world = toolsWorld({
    script: (n) =>
      [step('I will look.', shell('ls')), step('Two files.'), step('Yes, two.')][n - 1]!,
  })
  const runId = await world.start()
  await world.over(runId)
  expect(chatTexts(world.db, runId).join('')).toBe('I will look.\n\nTwo files.')
  expect(runRow(world.db, runId)).toMatchObject({
    output: 'I will look.\n\nTwo files.',
    tools_used: '["terminal"]',
  })
  expect(rows(world.db, 'SELECT tool, preview, status, result_preview FROM tool_calls')).toEqual([
    { tool: 'terminal', preview: 'ls', status: 'ok', result_preview: 'did ls' },
  ])
  await world.over(await world.start())
  const { messages } = world.provider.requests[2]!
  expect(messages.map((message) => message.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'user']) // prettier-ignore
  expect(JSON.stringify(messages[2])).toContain('did ls')
})

test('nothing of a step is sent again: an error after its tools ran begins at the results', async () => {
  const world = toolsWorld({
    script: (n) =>
      [step('', shell('ls')), [{ fail: 'overloaded' as const }], step('Done.')][n - 1]!,
  })
  const runId = await world.start()
  await world.until(() => world.provider.requests.length === 2)
  while (!world.isOver(runId) && world.clock.step()) await tick(6)
  expect([world.status(runId), world.starts()]).toEqual(['completed', ['ls']])
  const [, second, third] = world.provider.requests
  expect(third!.messages).toEqual(second!.messages)
})
