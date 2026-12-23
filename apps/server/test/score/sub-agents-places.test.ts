import { expect, test } from 'vitest'
import { AllWaiting } from '../../src/runtimes/score/sub-agents/child-places.ts'
import { AGENTS, engineSuite } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import { delegate, helpersWorld, isHelper, taskOf } from './sub-agents-helpers.ts'
import { nothingOpen, shell, step } from './tools-loop-helpers.ts'

// A turn whose helpers all wait for the person has no place meanwhile (RT-runtime.md 3.2).

engineSuite()

test('eight turns whose helpers all wait let others work, and each takes a place again before a helper of it goes on', async () => {
  const world = helpersWorld(
    [],
    {},
    {
      script(_, request) {
        const task = taskOf(request)
        const again = request.messages.at(-1)!.role === 'tool'
        if (isHelper(request)) return again ? step('Done.') : step('', shell(`rm -rf ${task}`))
        if (again || task === 'plain') return step('Done.')
        if (task === 'busy') return step('', shell('hang'))
        return step('', delegate([`${task}-a`, `${task}-b`]))
      },
    },
  )
  const { engine } = world
  const turn = (i: number, text: string) => world.start(AGENTS[i % 4]!, text)
  const asking = await Promise.all(Array.from({ length: 8 }, (_, i) => turn(i, `t${i}`)))
  await world.until(() => world.pending().length === 16, 'all the cards')
  await tick()
  expect(engine.hasPlace()).toBe(true)
  // Nobody has answered yet, and others work and end.
  const plain = await Promise.all(Array.from({ length: 8 }, (_, i) => turn(i, 'plain')))
  for (const runId of plain) await world.over(runId)
  expect(world.starts()).toEqual([])

  const busy = await Promise.all(Array.from({ length: 8 }, (_, i) => turn(i, 'busy')))
  await world.until(() => world.starts().length === 8, 'the busy turns')
  expect(engine.hasPlace()).toBe(false)
  // Allowed, but its turn has no place: nothing of it goes on, until one is free.
  const [first] = asking
  await world.answer(first!, 'once')
  await tick(40)
  expect(world.starts()).toHaveLength(8)
  await world.stop(busy[0]!, AGENTS[0])
  await world.until(() => world.starts().length === 9, 'the helper that was allowed')
  expect(world.starts().at(-1)).toMatch(/^rm -rf t0-/)

  // One that waits for its place is stopped like any other.
  await world.answer(asking[1]!, 'once')
  await world.stop(asking[1]!, AGENTS[1])
  expect(world.status(asking[1]!)).toBe('cancelled')
  await Promise.all(busy.slice(1).map((runId, i) => world.stop(runId, AGENTS[(i + 1) % 4])))
  for (const runId of asking)
    while (!world.isOver(runId)) {
      if (world.pending(runId).length > 0) await world.answer(runId, 'once')
      await tick(2)
    }
  expect(asking.map(world.status)).toEqual(asking.map((_, i) => (i === 1 ? 'cancelled' : 'completed'))) // prettier-ignore
  await tick()
  expect(engine.hasPlace()).toBe(true)
  nothingOpen(world.db)
  expect([world.wrong, world.errors, world.helperErrors]).toEqual([[], [], []])
})

test('a turn’s place isn’t given away between two helpers, only while somebody is really asked', () => {
  const told: boolean[] = []
  const waiting = new AllWaiting(['a', 'b', 'c'], (on) => told.push(on))
  // One at a time: the others are held.
  waiting.held(['b', 'c'])
  waiting.finished('a')
  waiting.held(['c'])
  expect(told).toEqual([])
  waiting.waits('b', true)
  expect(told).toEqual([true])
  waiting.waits('b', false)
  expect(told).toEqual([true, false])
  waiting.finished('b')
  waiting.waits('c', true)
  waiting.finished('c')
  expect(told).toEqual([true, false, true, false])
})
