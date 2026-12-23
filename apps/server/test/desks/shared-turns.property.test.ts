import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createSharedTurns, SHARED_WAIT_MS } from '../../src/desks/shared-turns.ts'
import { DeskError } from '../../src/desks/types.ts'
import { MadeUpClock } from '../score/docker-made-up.ts'
import { never } from './made-up.ts'

// The shared browser: one agent at a time, from the first call of a turn to its end.

function world() {
  const clock = new MadeUpClock()
  const running = new Set<string>()
  const turns = createSharedTurns({
    ...{ clock, running: (run) => running.has(run), nameOf: (id) => id },
  })
  return { clock, running, turns }
}
const user = (agentId: string, runId = `${agentId}-1`) => ({ agentId, runId })

test('two at the same moment: the second waits five minutes, and is told who has it', async () => {
  const { clock, running, turns } = world()
  running.add('lead-1').add('builder-1')
  await Promise.all([turns.take(user('lead'), never), turns.take(user('lead'), never)])
  const second = expect(turns.take(user('builder'), never)).rejects.toThrow(
    'The shared browser is in use by lead.',
  )
  await clock.pass(SHARED_WAIT_MS)
  await second
  const third = turns.take(user('builder'), never)
  turns.end('lead-1')
  await third
  expect(turns.user()).toEqual(user('builder'))
})

test('an agent that is removed, or whose turn is stopped or forgotten, leaves it to the next', async () => {
  for (const how of ['removed', 'ended', 'forgotten'] as const) {
    const { clock, running, turns } = world()
    running.add('lead-1').add('builder-1')
    await turns.take(user('lead'), never)
    const next = turns.take(user('builder'), never)
    await clock.pass(1000)
    if (how === 'removed') turns.agentGone('lead')
    else if (how === 'ended') turns.end('lead-1')
    else running.delete('lead-1')
    await clock.until(next)
    expect(turns.user()).toEqual(user('builder'))
    // A late call of the turn that is over gets nothing.
    running.delete('lead-1')
    await expect(turns.take(user('lead'), never)).rejects.toThrow(DeskError)
  }
})

const step = fc.oneof(
  fc.record({ do: fc.constantFrom('call', 'call', 'end', 'forget', 'remove'), run: fc.nat(5) }),
  fc.record({ do: fc.constant('stopped call'), run: fc.nat(5) }),
  fc.record({ do: fc.constant('pass'), ms: fc.constantFrom(0, 1000, 60_000, SHARED_WAIT_MS) }),
)
test('random orders: only a running turn has it, one at a time, and every call ends', async () => {
  const seen = { given: 0, refused: 0 }
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 3, maxLength: 30 }), async (steps) => {
      const { clock, running, turns } = world()
      const wrong: string[] = []
      const open = new Set<Promise<void>>()
      const runs = Array.from({ length: 6 }, (_, i) => user(['lead', 'builder'][i % 2]!, `r${i}`))
      for (const { runId } of runs) running.add(runId)
      for (const one of steps as { do: string; run?: number; ms?: number }[]) {
        const who = runs[one.run ?? 0]!
        const before = turns.user()
        if (one.do === 'pass') await clock.pass(one.ms!)
        else if (one.do === 'end') {
          running.delete(who.runId)
          turns.end(who.runId)
        } else if (one.do === 'forget') running.delete(who.runId)
        else if (one.do === 'remove') turns.agentGone(who.agentId)
        else {
          const stop = new AbortController()
          const call = turns.take(who, stop.signal).then(
            () => {
              seen.given += 1
              if (turns.user()?.runId !== who.runId && running.has(who.runId))
                if (turns.user() !== null) wrong.push('two have it')
            },
            () => void (seen.refused += 1),
          )
          open.add(call)
          void call.then(() => open.delete(call))
          if (one.do === 'stopped call') stop.abort(new Error('stopped'))
        }
        await clock.pass(0)
        const after = turns.user()
        if (after && !running.has(after.runId)) wrong.push('an ended turn has it')
        // It changes hands only when the one before was done.
        const lost = one.do === 'end' || one.do === 'forget' || one.do === 'remove'
        if (before && after && before.runId !== after.runId && !lost && one.do !== 'pass')
          wrong.push('taken from a running turn')
      }
      await clock.pass(SHARED_WAIT_MS + 10_000)
      expect(wrong).toEqual([])
      expect(open.size).toBe(0)
    }),
    { numRuns: 150 },
  )
  expect(seen.given).toBeGreaterThan(50)
  expect(seen.refused).toBeGreaterThan(50)
})
