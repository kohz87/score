import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { appDisk, GREW, GROWS_MAX_BYTES, watchDisk } from '../../src/work-apps/disk-watch.ts'
import { realClock } from '../score/engine-helpers.ts'

test('what a start adds counts, not what was there before; nothing is looked at once it is over', async () => {
  const sizes = [5 * GROWS_MAX_BYTES, 6 * GROWS_MAX_BYTES, 6 * GROWS_MAX_BYTES + 1]
  const over = new AbortController()
  const stopped: string[] = []
  let looks = 0
  watchDisk({
    disk: {
      free: () => Promise.resolve(Infinity),
      size: () => Promise.resolve(sizes[looks++] ?? 0),
      deleted: () => Promise.resolve(0),
    },
    clock: { ...realClock, sleep: () => Promise.resolve() },
    ...{ folders: ['/srv/copy'], pid: 1, signal: over.signal },
    onError: (error) => expect(error).toBeUndefined(),
    stop(why) {
      stopped.push(why)
      over.abort()
    },
  })
  await expect.poll(() => stopped).toEqual([GREW])
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(looks).toBe(3)
})

test('files with nothing in them count too', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'empty-'))
  const size = () => appDisk.size(folder, new AbortController().signal)
  mkdirSync(join(folder, 'many'))
  const before = await size()
  for (let n = 0; n < 200; n += 1) writeFileSync(join(folder, 'many', String(n)), '')
  expect(await size()).toBeGreaterThanOrEqual(before + 200 * 4096)
  rmSync(folder, { recursive: true })
})
