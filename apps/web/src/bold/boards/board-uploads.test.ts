import { BoardNewItemSchema, type BoardNewItem } from '@score/contract'
import { expect, test, vi } from 'vitest'
import { ApiError } from '../../data/api.ts'
import { testImage } from './board-test-server.ts'
import {
  createUploads,
  failedWords,
  firstSize,
  imageName,
  refusal,
  refusedWords,
  type Upload,
} from './board-uploads.ts'

// U2-8c: an image is on the board only once its file is in Score, and one that fails leaves nothing.

const { mediaId } = testImage().image!
const ready = (name: string) => {
  const size = { w: 1_600, h: 900 }
  return {
    ...{ file: new File(['x'], `${name}.png`), name, url: `blob:${name}`, size },
    box: { x: 10, y: 20, ...firstSize(size) },
  }
}
function start() {
  const open: {
    name: string
    signal: AbortSignal
    part(at: number): void
    end(error?: unknown): Promise<void>
  }[] = []
  const added: BoardNewItem[] = []
  const [failed, release] = [vi.fn(), vi.fn()]
  let list: readonly Upload[] = []
  const uploads = createUploads({
    send: ({ name }, part, signal) =>
      new Promise((resolve, reject) => {
        open.push({
          ...{ name, part, signal },
          async end(error) {
            if (error === undefined) resolve(mediaId)
            else reject(error as Error)
            for (let at = 0; at < 9; at++) await Promise.resolve()
          },
        })
      }),
    add: (card) => added.push(card),
    changed: (next) => (list = next),
    ...{ failed, release },
  })
  return { uploads, open, added, failed, release, now: () => list }
}

test('each becomes a card where its place was, three at a time, and its place goes', async () => {
  const { uploads, open, added, release, now } = start()
  uploads.begin(['a', 'b', 'c', 'd', 'e'].map(ready))
  expect(open.map(({ name }) => name)).toEqual(['a', 'b', 'c'])
  expect([added.length, now().length]).toEqual([0, 5])
  expect(uploads.boxes()).toHaveLength(5)
  open[0]!.part(0.5)
  open[0]!.part(0.505)
  expect(now()[0]!.part).toBe(0.5)
  await open[1]!.end()
  expect(added).toMatchObject([
    {
      kind: 'image',
      text: 'b',
      x: 10,
      y: 20,
      w: 480,
      h: 270,
      image: { mediaId, w: 1_600, h: 900 },
    },
  ])
  expect(BoardNewItemSchema.safeParse(added[0]).success).toBe(true)
  expect(now().map(({ name }) => name)).toEqual(['a', 'c', 'd', 'e'])
  expect(release).toHaveBeenCalledWith('blob:b')
  expect(open.map(({ name }) => name)).toEqual(['a', 'b', 'c', 'd'])
  for (const one of open.slice()) await one.end()
  await open[4]!.end()
  expect([added.length, now().length, release.mock.calls.length]).toEqual([5, 0, 5])
})

test('a failure says why, leaves the board alone, and can be tried again or let go', async () => {
  const { uploads, open, added, failed, release, now } = start()
  uploads.begin([ready('a'), ready('b')])
  // What is on its way isn't begun a second time.
  uploads.again(now()[0]!.key)
  expect([now().length, open.length]).toEqual([2, 2])
  await open[0]!.end(new ApiError(507, 'media_quota_exceeded', 'Full.'))
  await open[1]!.end(new ApiError(0, 'network_error', 'x'))
  expect(added).toEqual([])
  expect(failed).toHaveBeenCalledTimes(2)
  expect(now().map(({ problem }) => problem)).toEqual([
    'Score’s attachment storage is full, so the picture wasn’t saved.',
    'The connection dropped, so the picture didn’t arrive.',
  ])
  uploads.again(now()[0]!.key)
  expect(now()[0]).toMatchObject({ problem: null, part: 0 })
  await open[2]!.end()
  expect(added).toHaveLength(1)
  uploads.drop(now()[0]!.key)
  expect([now().length, release.mock.calls.length]).toEqual([0, 2])
})

test('what is on its way or waits for its turn can be cancelled, and never comes after all (U2-9k)', async () => {
  const { uploads, open, added, failed, release, now } = start()
  uploads.begin(['a', 'b', 'c', 'd', 'e'].map(ready))
  const keys = now().map(({ key }) => key)
  uploads.drop(keys[4]!)
  uploads.drop(keys[0]!)
  expect(open.map(({ signal }) => signal.aborted)).toEqual([true, false, false])
  expect(now().map(({ name }) => name)).toEqual(['b', 'c', 'd'])
  // The browser says that it was stopped, and the next one begins.
  await open[0]!.end(new DOMException('stopped', 'AbortError'))
  expect(open.map(({ name }) => name)).toEqual(['a', 'b', 'c', 'd'])
  // This one had arrived when it was cancelled.
  uploads.drop(keys[1]!)
  await open[1]!.end()
  for (const one of open.slice(2)) await one.end()
  expect(added.map(({ text }) => text)).toEqual(['c', 'd'])
  expect([now().length, open.length, release.mock.calls.length]).toEqual([0, 4, 5])
  expect(failed).not.toHaveBeenCalled()
})

test('when the page goes, what is on its way still arrives, and what fails is let go', async () => {
  const { uploads, open, added, failed, release, now } = start()
  uploads.begin([ready('a'), ready('b'), ready('c')])
  await open[0]!.end(new Error('x'))
  uploads.leave()
  await open[1]!.end()
  await open[2]!.end(new Error('x'))
  expect([added.length, now().length, release.mock.calls.length]).toEqual([1, 0, 3])
  expect(failed).toHaveBeenCalledTimes(1)
})

test('a file that a board doesn’t take is refused in a sentence before it is sent', () => {
  const file = (type: string, size = 9, name = 'plan') => ({ name, type, size })
  for (const type of ['png', 'jpeg', 'gif', 'webp'])
    expect(refusal(file(`image/${type}`))).toBeNull()
  for (const type of ['image/svg+xml', 'image/avif', 'text/html', 'application/pdf', ''])
    expect(refusal(file(type))).toBe(
      'plan isn’t a picture for a board. A board takes PNG, JPEG, GIF and WebP.',
    )
  expect(refusal(file('image/png', 8 * 1024 * 1024))).toBeNull()
  expect(refusal(file('image/png', 8 * 1024 * 1024 + 1))).toBe('plan is larger than 8 MB.')
  expect(refusal(file('image/png', 0))).toBe('plan is empty.')
  expect(refusedWords([])).toBeNull()
  expect(refusedWords(['A.', 'B.'])).toBe('A. 1 more file wasn’t added either.')
  expect(refusedWords(['A.', 'B.', 'C.'])).toBe('A. 2 more files weren’t added either.')
  for (const status of [413, 415])
    expect(failedWords(new ApiError(status, 'x', 'x'))).toMatch(/\.$/)
  expect(failedWords(new ApiError(401, 'not_paired', 'Pair this browser first.'))).toBe(
    'Pair this browser first.',
  )
})

test('an image is at most 480 wide at first, and never larger than its picture', () => {
  expect(firstSize({ w: 1_600, h: 900 })).toEqual({ w: 480, h: 270 })
  expect(firstSize({ w: 300, h: 100 })).toEqual({ w: 300, h: 100 })
  // On a phone: with a little room beside it.
  expect(firstSize({ w: 1_600, h: 900 }, 390)).toEqual({ w: 350, h: 197 })
  expect(firstSize({ w: 1_600, h: 900 }, 100)).toEqual({ w: 160, h: 90 })
  // The smallest that a board takes.
  expect(firstSize({ w: 1, h: 1 })).toEqual({ w: 20, h: 20 })
})

test('its name is the file’s without the ending, and a screenshot’s says "Image"', () => {
  const names = {
    'floor plan.v2.png': 'floor plan.v2',
    'image.png': 'Image',
    '': 'Image',
    '.png': 'Image',
  }
  for (const [name, wanted] of Object.entries(names)) expect(imageName({ name })).toBe(wanted)
  expect(imageName({ name: `${'🎨'.repeat(300)}.png` })).toBe('🎨'.repeat(200))
})
