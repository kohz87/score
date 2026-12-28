import { expect, test } from 'vitest'
import { GREW, GROWS_MAX_BYTES, watchDisk } from '../../src/work-apps/disk-watch.ts'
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
    },
    clock: { ...realClock, sleep: () => Promise.resolve() },
    ...{ folders: ['/srv/copy'], signal: over.signal },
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
