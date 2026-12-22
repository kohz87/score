import { expect, test } from 'vitest'
import { deleteToolRowsOfRoom } from '../../src/runtimes/score/tool-rows.ts'
import { deleteScoreRowsOfRoom } from '../../src/runtimes/score/transcript.ts'
import { chatTexts, engineSuite, rows, runRow } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import { checkHelpers, delegate, helpersWorld } from './sub-agents-helpers.ts'
import { nothingOpen, shell, step, type ToolsWorld } from './tools-loop-helpers.ts'

// Helpers that wait for the person, for a place, or are stopped.

engineSuite()

const cardsOf = (db: ToolsWorld['db']) =>
  rows(
    db,
    "SELECT id, status, command, description, hook_session_id FROM approvals WHERE origin = 'score-agent' ORDER BY rowid",
  )
type World = ReturnType<typeof helpersWorld>
const decide = async (world: World, id: unknown, choice: 'once' | 'session' | 'deny') => {
  expect(await world.gate.decide(String(id), choice)).toBe(true)
  await world.gate.outbox.runOnce()
  await tick(20)
}
const cards = async (world: World, count: number) => {
  await world.until(() => world.pending().length === count, `${count} cards`)
  await tick(10)
  return cardsOf(world.db)
}
const startsOf = (world: World) => world.starts().filter((command) => command.startsWith('rm'))

test('two cards at once, answered in the other order: each answer reaches its own helper', async () => {
  const world = helpersWorld([step('', delegate(['one', 'two', 'three']))], {
    one: [step('', shell('rm -rf a'))],
    two: [step('', shell('rm -rf b'))],
    three: [step('', shell('wait')), step('', shell('hang'))],
  })
  const runId = await world.start()
  const [first, second] = await cards(world, 2)
  const sessions = rows(world.db, "SELECT session_id FROM score_sessions WHERE session_id LIKE 'sa_%'").map((row) => row['session_id']) // prettier-ignore
  for (const card of [first!, second!]) {
    expect(sessions).toContain(card['hook_session_id'])
    expect(String(card['description'])).toMatch(/\nAsked by a helper of builder\.$/)
  }
  expect(first!['hook_session_id']).not.toBe(second!['hook_session_id'])
  expect(world.status(runId)).toBe('waiting_for_approval')

  await decide(world, second!['id'], 'once')
  expect(startsOf(world)).toEqual([second!['command']])
  // The other card is still open.
  expect(world.status(runId)).toBe('waiting_for_approval')
  await decide(world, first!['id'], 'deny')
  expect(world.status(runId)).toBe('running')
  expect(startsOf(world)).toEqual([second!['command']])

  expect(await world.stop(runId)).toBe('stopped')
  expect(world.status(runId)).toBe('cancelled')
  checkHelpers(world.db, world.seen, world.wrong)
  nothingOpen(world.db)
})

test('"for this session" is the chat’s: it holds for the next helper, and for the turn itself', async () => {
  const world = helpersWorld(
    [
      step('', delegate(['no', 'yes'])),
      step('', delegate(['later'], 'd-2')),
      step('', shell('rm -rf same')),
    ],
    Object.fromEntries(
      ['no', 'yes', 'later'].map((goal) => [goal, [step('', shell('rm -rf same'))]]),
    ),
  )
  const runId = await world.start()
  const [first, second] = await cards(world, 2)
  await decide(world, first!['id'], 'deny')
  expect(startsOf(world)).toEqual([])
  await decide(world, second!['id'], 'session')
  await world.over(runId)
  expect(startsOf(world)).toHaveLength(3)
  expect(cardsOf(world.db)).toHaveLength(2)
  const grants = rows(world.db, 'SELECT session_id FROM score_grants')
  expect(grants).toEqual([{ session_id: runRow(world.db, runId)['session_id'] }])
})

test('three refusals in a row end that helper, and not the turn', async () => {
  const no = ['a', 'b', 'c', 'd'].map((name) => step('', shell(`rm -rf ${name}`)))
  const world = helpersWorld([step('', delegate(['pushy', 'calm']))], { pushy: no })
  const runId = await world.start()
  for (let i = 0; i < 3; i += 1) await world.answer(runId, 'deny').then(() => tick(20))
  await world.over(runId)
  expect(world.answers()).toEqual([
    {
      ok: true,
      text: "Helper 1 (failed): It stopped, because the person didn't allow what it tried.\n\nHelper 2 (done): Done with calm.",
    },
  ])
  expect([world.status(runId), startsOf(world)]).toEqual(['completed', []])
})

const HOUR = 3_600_000

test('the turn’s 30 minutes stand still only while every helper that is left waits for the person', async () => {
  const world = helpersWorld([step('', delegate(['asks', 'works']))], {
    asks: [step('', shell('rm -rf a'))],
    works: [step('', shell('wait')), step('', shell('hang'))],
  })
  const runId = await world.start()
  await world.until(() => world.starts().includes('hang') && world.pending().length === 1)
  // One works: the time runs, and the helper that works is stopped after its own 15 minutes.
  const minutes = () => (world.clock.time - began) / 60_000
  const began = world.clock.time
  while (world.seen.at(-1)?.what !== 'end' || world.starts().at(-1) !== 'hang') {
    expect(world.clock.step()).toBe(true)
    await tick(10)
  }
  expect(minutes()).toBe(15)
  // The one that is left waits: 50 minutes more end nothing.
  world.clock.time += 50 * 60_000 - 15 * 60_000
  await tick(10)
  expect(world.isOver(runId)).toBe(false)
  await world.answer(runId, 'once')
  await world.over(runId)
  expect(world.status(runId)).toBe('completed')
  expect(world.answers()[0]!.text).toMatch(
    /^Helper 1 \(done\).*\n\nHelper 2 \(failed\): It stopped after 15 minutes\.$/,
  )
  expect(world.clock.time - began).toBeLessThan(HOUR)
})

test('Stop ends those who work, wait for a card and wait for a place; nobody else starts', async () => {
  const goals = Array.from({ length: 12 }, (_, i) => `t${i}`)
  const world = helpersWorld(
    [step('I will share this out. ', delegate(goals))],
    Object.fromEntries(goals.map((goal) => [goal, [step('Secret words. ', shell('hang'))]])),
  )
  const runId = await world.start()
  await world.until(() => world.starts().length === 8, 'eight commands')
  await tick(20)
  expect(world.helperRequests()).toHaveLength(8)
  expect(await world.stop(runId)).toBe('stopped')
  await tick(20)
  expect(world.helperRequests()).toHaveLength(8)
  checkHelpers(world.db, world.seen, world.wrong)
  nothingOpen(world.db)
  expect(runRow(world.db, runId)).toMatchObject({
    status: 'cancelled',
    output: 'I will share this out. ',
  })
  expect(chatTexts(world.db, runId).join('')).not.toContain('Secret')
  expect([world.errors, world.helperErrors]).toEqual([[], []])

  // The chat can be deleted, helpers and all.
  world.db.tx((sqlite) => {
    deleteToolRowsOfRoom(sqlite, 'direct-builder')
    deleteScoreRowsOfRoom(sqlite, 'direct-builder')
  })
  expect(rows(world.db, 'SELECT 1 FROM score_entries')).toEqual([])
})

test('a helper that waits for the person lets another one work', async () => {
  const goals = Array.from({ length: 9 }, (_, i) => `t${i}`)
  const world = helpersWorld(
    [step('', delegate(goals))],
    Object.fromEntries(
      goals.map((goal, i) => [goal, [step('', shell(i < 8 ? `rm -rf ${goal}` : 'ls'))]]),
    ),
  )
  const runId = await world.start()
  await cards(world, 8)
  await world.until(() => world.starts().includes('ls'), 'the ninth')
  while (!world.isOver(runId)) {
    if (world.pending().length > 0) await world.answer(runId, 'once')
    await tick(5)
  }
  expect(world.status(runId)).toBe('completed')
  expect(world.starts()).toHaveLength(9)
})
