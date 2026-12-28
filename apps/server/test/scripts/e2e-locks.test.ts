import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { takeTurn } from '../../../../e2e/lock-queue.ts'

// The locks of the browser tests (NEW LW-s-20).

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'e2e-locks-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('one at a time, and while one waits nobody else has two turns', async () => {
  // How long each worker keeps the lock, turn after turn, without a pause in between.
  const workers = fc.array(fc.array(fc.nat(30), { minLength: 1, maxLength: 3 }), { minLength: 2, maxLength: 4 }) // prettier-ignore
  let run = 0
  await fc.assert(
    fc.asyncProperty(workers, async (all) => {
      const lock = join(dir, `${(run += 1)}.lock`)
      const said: { who: number; what: 'asks' | 'has' }[] = []
      let holders = 0
      const work = async (holds: number[], who: number) => {
        for (const hold of holds) {
          said.push({ who, what: 'asks' })
          const done = await takeTurn(lock, { stuckMs: 20_000 })
          said.push({ who, what: 'has' })
          expect((holders += 1)).toBe(1)
          await wait(hold)
          holders -= 1
          done()
        }
      }
      await Promise.all(all.map(work))
      said.forEach(({ who, what }, at) => {
        if (what !== 'asks') return
        const until = said.findIndex((one, n) => n > at && one.who === who)
        const others = said.slice(at, until).filter((one) => one.what === 'has')
        expect(new Set(others.map((one) => one.who)).size).toBe(others.length)
      })
    }),
    { numRuns: 8 },
  )
}, 60_000)

test('what a worker that crashed left is taken away, its lock and its place', async () => {
  const lock = join(dir, 'a.lock')
  const place = join(`${lock}.queue`, '000')
  mkdirSync(lock)
  mkdirSync(`${lock}.queue`)
  writeFileSync(place, '')
  const old = new Date(Date.now() - 61_000)
  for (const path of [lock, place]) utimesSync(path, old, old)
  const done = await takeTurn(lock, { stuckMs: 5000 })
  done()
})

test('it goes on waiting while others have their turns, and gives up when one never ends', async () => {
  const lock = join(dir, 'a.lock')
  const first = await takeTurn(lock, { stuckMs: 1000 })
  const second = takeTurn(lock, { stuckMs: 1000 })
  await wait(20)
  let moves = 0
  const third = takeTurn(lock, { stuckMs: 1000, onMove: () => (moves += 1) })
  const from = Date.now()
  await wait(700)
  first()
  const end = await second
  // The one that has it now never gives it back.
  await expect(third).rejects.toThrow('Nobody’s turn ended.')
  expect(Date.now() - from).toBeGreaterThan(1600)
  expect(moves).toBe(2)
  end()
})
