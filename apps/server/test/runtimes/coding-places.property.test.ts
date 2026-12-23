import fc from 'fast-check'
import { expect, test } from 'vitest'
import '../helpers/fast-check-seed.ts'
import { CodingPlaces } from '../../src/runtimes/coding/places.ts'

// RT.CC-1: never more turns with a place than the setting at the moment a place is given, in the order they came, and
// nobody waits while a place is free.

const flush = async () => {
  for (let step = 0; step < 6; step += 1) await Promise.resolve()
}

test('random turns, ends, stops and settings', async () => {
  const act = fc.oneof(
    fc.record({ kind: fc.constant('come' as const) }),
    fc.record({ kind: fc.constantFrom('end' as const, 'stop' as const), pick: fc.nat(20) }),
    fc.record({ kind: fc.constant('limit' as const), pick: fc.integer({ min: 1, max: 3 }) }),
  )
  await fc.assert(
    fc.asyncProperty(fc.array(act, { maxLength: 40 }), async (acts) => {
      let limit = 1
      const places = new CodingPlaces((runtime) => (runtime === 'claude-code' ? limit : null))
      const waiting: string[] = []
      const running = new Map<string, () => void>()
      const stopped = new Set<string>()
      const all: Promise<void>[] = []
      const begun: string[] = []
      let n = 0
      for (const one of acts) {
        if (one.kind === 'come') {
          const id = `run-${++n}`
          waiting.push(id)
          all.push(
            places.hold(
              'claude-code',
              id,
              () => stopped.has(id),
              () => {
                waiting.splice(waiting.indexOf(id), 1)
                // Who gave up runs without a place, and a launch asks for one.
                expect(places.has('claude-code', id)).toBe(!stopped.has(id))
                if (stopped.has(id)) return Promise.resolve()
                begun.push(id)
                expect(running.size).toBeLessThan(limit)
                return new Promise<void>((end) => running.set(id, end))
              },
            ),
          )
        } else if (one.kind === 'limit') {
          limit = one.pick
          places.look()
        } else if (one.kind === 'end' && running.size > 0) {
          const id = [...running.keys()][one.pick % running.size]!
          running.get(id)!()
          running.delete(id)
        } else if (one.kind === 'stop' && waiting.length > 0) {
          stopped.add(waiting[one.pick % waiting.length]!)
          places.look()
        }
        await flush()
        expect(waiting.length > 0 && running.size < limit).toBe(false)
        for (const id of waiting) expect(places.isWaiting('claude-code', id)).toBe(true)
      }
      expect(begun).toEqual([...begun].sort((a, b) => Number(a.slice(4)) - Number(b.slice(4))))
      while (running.size > 0) {
        for (const [id, end] of running) {
          running.delete(id)
          end()
        }
        await flush()
      }
      await Promise.all(all)
    }),
    { numRuns: 300 },
  )
})

test('a program without a limit never waits', async () => {
  const places = new CodingPlaces(() => null)
  let running = 0
  const turns = [1, 2, 3].map((id) =>
    places.hold(
      'codex',
      String(id),
      () => false,
      async () => void (running += 1),
    ),
  )
  expect(running).toBe(3)
  expect(places.has('codex', 'any')).toBe(true)
  await Promise.all(turns)
})

test('a turn that fails gives its place back', async () => {
  const places = new CodingPlaces(() => 1)
  const never = () => false
  await expect(
    places.hold('claude-code', 'a', never, () => Promise.reject(new Error('no'))),
  ).rejects.toThrow('no')
  await places.hold('claude-code', 'b', never, () => Promise.resolve())
})
