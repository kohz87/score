import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  isTooSmall,
  readEnd,
  shortOf,
  watchMemory,
  type AppMemory,
} from '../../src/work-apps/memory.ts'
import { realClock } from '../score/engine-helpers.ts'

const GB = 1024 ** 3

test('LW-s9: an app starts only when its share and 8 GB more are free, for each that starts at that moment', () => {
  const figures = [fc.integer({ min: 0, max: 200 * 1024 }), fc.integer({ min: 4, max: 8 }), fc.integer({ min: 1, max: 3 })] as const // prettier-ignore
  fc.assert(
    fc.property(...figures, (mb, share, starting) => {
      const short = shortOf({ available: () => mb * 1024 ** 2 }, share, starting)
      expect(short === null).toBe(mb * 1024 ** 2 - starting * share * GB >= 8 * GB)
      if (short) expect(short.freeGb).toBeLessThan(short.needsGb)
      // What it says can never be waited for is really never enough.
      if (isTooSmall({ total: () => mb * 1024 ** 2 }, share)) expect(short).not.toBeNull()
    }),
  )
})

test('LW-s-16: only a program that ended in this unit counts, with whose limit it was', () => {
  const count = fc.integer({ min: 0, max: 5 })
  fc.assert(
    fc.property(count, count, count, (max, oom, kills) => {
      const events = `low 0\nhigh 0\nmax ${max}\noom ${oom}\noom_kill ${kills}\noom_group_kill 3\n`
      expect(readEnd(events)).toBe(kills === 0 ? null : oom > 0 ? 'own' : 'together')
    }),
  )
  expect(readEnd('')).toBeNull()
})

test('it looks in the unit of the app alone, once its process is in it, and says it once', async () => {
  const over = new AbortController()
  const asked: string[] = []
  const said: string[] = []
  let looks = 0
  const memory: AppMemory = {
    ...{ total: () => 64 * GB, available: () => 0 },
    folderOf: (_pid, unit) => (looks++ < 2 ? null : `/made/up/${unit}`),
    endedIn: (folder) => (asked.push(folder) < 3 ? null : 'together'),
  }
  const clock = { ...realClock, sleep: () => Promise.resolve() }
  const stop = (end: string) => void said.push(end)
  await watchMemory({ memory, clock, pid: 7, unit: 'a.scope', signal: over.signal, stop })
  expect([looks, asked, said]).toEqual([3, Array(3).fill('/made/up/a.scope'), ['together']])
})
