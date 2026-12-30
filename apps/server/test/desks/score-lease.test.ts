import { expect, test } from 'vitest'
import { AGENT_WAITS_MS, createScoreLease } from '../../src/desks/score-lease.ts'
import { DeskError } from '../../src/desks/types.ts'
import { MadeUpClock } from '../score/docker-made-up.ts'
import { never } from './made-up.ts'

// Score's own lease by itself: the agent's step under way, and those who wait.

function world() {
  const clock = new MadeUpClock()
  const seen = { on: true, letGo: 0, used: 0 }
  const lease = createScoreLease({
    running: () => seen.on,
    used: () => void (seen.used += 1),
    letGo: () => (seen.letGo++, Promise.resolve()),
    clock,
  })
  return { clock, seen, lease }
}

test('a person waits for the agent’s step; the agent’s next one waits for the person', async () => {
  const { clock, seen, lease } = world()
  const order: string[] = []
  const epochs: number[] = []
  const step = (name: string) =>
    lease.act('builder', never, async ({ epoch }) => {
      epochs.push(epoch)
      await clock.after(3000)
      order.push(name)
    })
  const first = step('first')
  await clock.pass(100)
  const take = lease.take('builder', 'desk:a').then((it) => (order.push('person'), it))
  await clock.pass(100)
  expect([lease.driving('builder'), lease.lease('builder').holder]).toEqual([true, 'agent'])
  const second = step('second')
  await clock.until(first)
  expect(await clock.until(take)).toEqual({ ok: true, epoch: 1 })
  expect(seen.letGo).toBe(1)
  await clock.pass(60_000)
  expect(order).toEqual(['first', 'person'])
  expect(await lease.handBack('builder', 'desk:a', 1)).toBe(true)
  await clock.until(second)
  expect(order).toEqual(['first', 'person', 'second'])
  // Another epoch: somebody was here in between.
  expect(epochs).toEqual([0, 2])
})

test('NEW DT-23: a person who waits for a step that nobody can stop gets the screen when it is over', async () => {
  const clock = new MadeUpClock()
  const lease = createScoreLease({
    ...{ clock, running: () => true, used: () => undefined, letGo: () => Promise.resolve() },
    longestMs: () => 30_000,
  })
  for (const [ms, ok] of [
    [20_000, true],
    [30_000, true],
    [40_000, false],
  ] as const) {
    // prettier-ignore
    const step = lease.act('builder', never, () => clock.after(ms))
    await clock.pass(0)
    const answer = await clock.until(lease.take('builder', 'desk:a'))
    expect([ms, answer.ok]).toEqual([ms, ok])
    if (answer.ok) await lease.handBack('builder', 'desk:a', answer.epoch)
    await clock.until(step)
  }
})

test('a step that takes too long is told to stop; one that doesn’t stop keeps the person out', async () => {
  const { clock, lease } = world()
  const obeys = lease.act('builder', never, async ({ signal }) => clock.sleep(1e9, signal))
  const failed = expect(obeys).rejects.toThrow()
  await clock.pass(0)
  expect(await clock.until(lease.take('builder', 'desk:a'))).toMatchObject({ ok: true })
  await failed
  expect(clock.now()).toBe(15_000)
  await lease.handBack('builder', 'desk:a', null)

  const stuck = Promise.withResolvers<void>()
  void lease.act('builder', never, () => stuck.promise)
  await clock.pass(0)
  expect(await clock.until(lease.take('builder', 'desk:b'))).toMatchObject({
    ok: false,
    why: 'failed',
  })
  expect(lease.lease('builder').holder).toBe('agent')
  expect(lease.driving('builder')).toBe(false)
  stuck.resolve()
})

test('who waits ends: with Stop, with a sentence after 35 minutes, or when the desk went off', async () => {
  const { clock, seen, lease } = world()
  await clock.until(lease.take('builder', 'desk:a'))
  const stop = new AbortController()
  const stopped = lease.waitForAgent('builder', stop.signal)
  stop.abort(new Error('stopped'))
  await expect(stopped).rejects.toThrow('stopped')
  const long = lease.waitForAgent('builder', never)
  const said = expect(long).rejects.toThrow(DeskError)
  await clock.pass(AGENT_WAITS_MS)
  await said
  // It crashed: nobody told the lease.
  const waits = lease.waitForAgent('builder', never)
  await clock.pass(1000)
  seen.on = false
  await clock.until(waits)
  expect(lease.lease('builder')).toMatchObject({ holder: 'agent', viewerId: null })
  expect(await lease.take('builder', 'desk:b')).toMatchObject({ ok: false, why: 'unavailable' })
})

test('another viewer or an older generation gives nothing back', async () => {
  const { clock, lease } = world()
  await clock.until(lease.take('builder', 'desk:a'))
  await lease.handBack('builder', 'desk:b', null)
  await lease.handBack('builder', 'desk:a', 7)
  expect(lease.lease('builder')).toEqual({ holder: 'human', viewerId: 'desk:a', epoch: 1 })
  expect(lease.inUse('builder')).toBe(true)
})
