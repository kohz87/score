import { expect, test } from 'vitest'
import { chatTexts, engineSuite, rows, runRow } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import {
  checkSeen,
  nothingOpen,
  shell,
  step,
  toolsWorld,
  type ToolsWorld,
} from './tools-loop-helpers.ts'

// Stop at each place a turn can be in (brief RT.R3-9, "Stop, in this order").

engineSuite()

const STOPPED = 'This run was stopped.'
const STOPPING = 'Stopped. Score is still making sure the last command has ended.'

function afterStop(world: ToolsWorld, runId: string): void {
  expect(world.status(runId)).toBe('cancelled')
  expect(chatTexts(world.db, runId).at(-1)).toBe(STOPPED)
  expect(world.errors).toEqual([])
  checkSeen(world.seen, world.wrong)
  nothingOpen(world.db)
}

test('in the text of a later step: the steps before it and the shown text stay', async () => {
  const world = toolsWorld({
    script: (n) =>
      n === 1
        ? step('First. ', shell('ls'))
        : [{ event: { kind: 'text', text: 'Now I ' } }, { hang: true }],
  })
  const runId = await world.start()
  await world.until(() => world.provider.requests.length === 2)
  // Pieces are joined for a tenth of a second before they are stored.
  await tick(2)
  world.clock.step()
  await world.until(() => chatTexts(world.db, runId).join('').includes('Now I'))
  expect(await world.stop(runId)).toBe('stopped')
  afterStop(world, runId)
  const texts = rows(
    world.db,
    "SELECT parts FROM score_entries WHERE role = 'assistant' ORDER BY seq",
  )
  expect(texts.map((row) => JSON.parse(String(row['parts']))[0].text)).toEqual([
    'First. ',
    'Now I ',
  ])
})

test('while the person is asked: the card closes and nothing starts', async () => {
  const world = toolsWorld({ script: () => step('', shell('rm -rf a')) })
  const runId = await world.start()
  await world.until(() => world.pending().length === 1)
  expect(world.status(runId)).toBe('waiting_for_approval')
  expect(await world.stop(runId)).toBe('stopped')
  afterStop(world, runId)
  expect(rows(world.db, 'SELECT closed_reason, decision_choice FROM approvals')).toEqual([
    { closed_reason: 'run_ended', decision_choice: null },
  ])
  expect(world.starts()).toEqual([])
})

test('while it waits for a place again', async () => {
  // The first turn asks; eight others then take every place and hold it.
  const world = toolsWorld({
    script: (n) => (n === 1 ? step('', shell('rm -rf a')) : [{ hang: true }]),
  })
  const runId = await world.start()
  await world.until(() => world.pending().length === 1)
  const others: string[] = []
  for (let i = 0; i < 8; i += 1) others.push(await world.start('lead'))
  expect(world.engine.hasPlace()).toBe(false)
  await world.answer(runId, 'once')
  await world.until(() => world.status(runId) === 'running')
  expect(world.starts()).toEqual([])
  expect(await world.stop(runId)).toBe('stopped')
  expect(world.status(runId)).toBe('cancelled')
  expect(world.starts()).toEqual([])
  // The wait took no place with it: one that ends makes room for exactly one.
  await world.stop(others[0]!, 'lead')
  expect(world.engine.hasPlace()).toBe(true)
  await world.start('reviewer')
  expect(world.engine.hasPlace()).toBe(false)
  await world.engine.close()
})

/** Presses Stop at the first point where `when` holds. */
function stopWhen(when: (world: ToolsWorld) => boolean, calls = [shell('ls'), shell('ls 2')]) {
  const found: { stop?: ReturnType<ToolsWorld['stop']>; runId?: string } = {}
  const made: { world?: ToolsWorld } = {}
  const world = (made.world = toolsWorld({
    script: () => step('', ...calls),
    point() {
      if (found.stop || !made.world || !when(made.world)) return
      found.runId = String(rows(made.world.db, 'SELECT id FROM runs')[0]!['id'])
      found.stop = made.world.stop(found.runId)
    },
  }))
  return { world, found }
}

test('between the permission and the start: the row is there, the tool is not', async () => {
  const started = (world: ToolsWorld) =>
    rows(world.db, "SELECT 1 FROM score_tool_runs WHERE state = 'started'").length > 0
  const { world, found } = stopWhen(started)
  const runId = await world.start()
  await world.over(runId)
  expect(await found.stop).toBe('stopped')
  afterStop(world, runId)
  expect(world.starts()).toEqual([])
  expect(rows(world.db, 'SELECT state FROM score_tool_runs')).toEqual([{ state: 'error' }])
})

test('in a command: it is ended first, and the next one never starts', async () => {
  const world = toolsWorld({ script: () => step('', shell('hang'), shell('ls')) })
  const runId = await world.start()
  await world.until(() => world.starts().length === 1)
  expect(await world.stop(runId)).toBe('stopped')
  expect(world.seen.map((each) => each.what)).toEqual(['request', 'start', 'stop', 'end'])
  afterStop(world, runId)
})

test('in a command that does not hear its signal: its sandbox is ended', async () => {
  const world = toolsWorld({ script: () => step('', shell('deaf'), shell('ls')) })
  const runId = await world.start()
  await world.until(() => world.starts().length === 1)
  expect(await world.stop(runId)).toBe('stopped')
  expect(world.seen.at(-1)).toMatchObject({ what: 'end', command: 'deaf' })
  afterStop(world, runId)
})

test('in a tool that never answers: after 5 seconds the run ends without it, and nobody knows how it went', async () => {
  const world = toolsWorld({ script: () => step('', shell('stuck'), shell('ls')) })
  const runId = await world.start()
  await world.until(() => world.starts().length === 1)
  const [stop, before] = [world.stop(runId), world.clock.time]
  await tick(4)
  expect(world.isOver(runId)).toBe(false)
  world.clock.step()
  expect(await stop).toBe('stopped')
  expect(world.clock.time - before).toBe(5000)
  expect(rows(world.db, 'SELECT state FROM score_tool_runs')).toEqual([{ state: 'unknown' }])
  expect(rows(world.db, 'SELECT status, result_preview FROM tool_calls')).toEqual([
    { status: 'error', result_preview: 'Stopped; whether this finished is unknown' },
  ])
  afterStop(world, runId)
})

test('while a result is stored: that result stays, and the next command never starts', async () => {
  const { world, found } = stopWhen((world) => world.seen.at(-1)?.what === 'end')
  const runId = await world.start()
  await world.over(runId)
  expect(await found.stop).toBe('stopped')
  afterStop(world, runId)
  expect(world.starts()).toEqual(['ls'])
  expect(rows(world.db, "SELECT parts FROM score_entries WHERE role = 'tool'")).toHaveLength(1)
})

test('in a web request: whether the other side got it is unknown', async () => {
  const world = toolsWorld({
    script: () =>
      step('', { callId: 'v', name: 'web_fetch', args: { url: 'https://example.com/hang' } }),
    slowTools: true,
  })
  const runId = await world.start()
  await world.answer(runId, 'once')
  await world.until(() => world.starts().length === 1)
  expect(await world.stop(runId)).toBe('stopped')
  expect(rows(world.db, 'SELECT tool, state FROM score_tool_runs')).toEqual([
    { tool: 'web_fetch', state: 'unknown' },
  ])
  afterStop(world, runId)
})

test('R3-9c, R3-9d: a sandbox nobody can reach is not called stopped, and its agent waits until it is gone', async () => {
  let down = true
  const world = toolsWorld({
    script: (n) => (n === 1 ? step('', shell('hang')) : step('Hi.')),
    daemonDown: () => down,
  })
  const runId = await world.start()
  await world.until(() => world.starts().length === 1)
  expect(await world.stop(runId)).toBe('unconfirmed')
  expect(chatTexts(world.db, runId)).toEqual([STOPPING])
  expect(runRow(world.db, runId)).toMatchObject({ status: 'cancelled' })
  // Asked again, it still isn't true.
  expect(await world.stop(runId)).toBe('unconfirmed')
  expect([world.engine.hasPlace('builder'), world.engine.hasPlace('lead')]).toEqual([false, true])
  await expect(world.start()).rejects.toMatchObject({ code: 'no_place' })
  await world.over(await world.start('lead'))

  down = false
  await world.engine.recover()
  expect(world.engine.hasPlace('builder')).toBe(true)
  expect(await world.stop(runId)).toBe('not_running')
  const next = await world.start()
  await world.over(next)
  expect(world.status(next)).toBe('completed')
})
