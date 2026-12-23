import type { BoardItem } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { YOU } from './board-copy.ts'
import { testId, testImage } from './board-test-server.ts'
import { picturesOf, type PictureTools } from './export-pictures.ts'
import { svgOf } from './export-svg.ts'

// U2-8g: the pictures of an exported board are in the file, and all of them together within the limit.

const item = (mediaId: string, w = 480): BoardItem => ({
  ...testImage({ w, h: (w * 9) / 16, image: { mediaId, w: 1_600, h: 900 } }),
  ...{ textRev: 1, layer: 1, by: YOU },
})
/** A picture weighs its width in bytes for each `weight`. */
const tools = (bytes: Record<string, number>, weight = 1): PictureTools => ({
  load: (id) =>
    bytes[id] === undefined
      ? Promise.reject(new Error('gone'))
      : Promise.resolve(new Blob([new Uint8Array(bytes[id])], { type: 'image/png' })),
  redraw: (_, wide) =>
    Promise.resolve(new Blob([new Uint8Array(Math.ceil(wide * weight))], { type: 'image/webp' })),
  toData: async (blob) =>
    `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}`,
})

test('while all fit they are the files themselves; one that is gone is counted', async () => {
  const [a, b] = [testId(), testId()]
  const got = await picturesOf([item(a), item(a), item(b)], tools({ [a]: 900 }))
  expect(got).toMatchObject({ smaller: false, missing: 1 })
  expect(got.pictures.get(a)).toMatch(/^data:image\/png;base64,/)
  expect([...got.pictures.keys()]).toEqual([a])
})

test('whatever they weigh, the file is within the limit or isn’t made', async () => {
  let [smaller, refused] = [0, 0]
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.tuple(fc.nat(4), fc.integer({ min: 160, max: 1_600 })), {
        minLength: 1,
        maxLength: 9,
      }),
      fc.array(fc.integer({ min: 1, max: 9_000 }), { minLength: 5, maxLength: 5 }),
      fc.integer({ min: 1_000, max: 30_000 }),
      async (uses, bytes, most) => {
        const ids = bytes.map(() => testId())
        const items = uses.map(([which, w]) => item(ids[which]!, w - (w % 16)))
        const sizes = Object.fromEntries(ids.map((id, at) => [id, bytes[at]!]))
        try {
          const got = await picturesOf(items, tools(sizes), most)
          smaller += Number(got.smaller)
          expect(got.pictures.size).toBe(new Set(uses.map(([which]) => which)).size)
          const { svg } = svgOf({ items, links: [] }, undefined, got.pictures)
          const data = [...svg.matchAll(/href="([^"]*)"/g)].map(([, one]) => one!.length)
          expect(data).toHaveLength(items.length)
          expect(data.reduce((sum, long) => sum + long, 0)).toBeLessThanOrEqual(most)
        } catch (error) {
          expect((error as Error).message).toBe('The pictures don’t fit')
          refused += 1
        }
      },
    ),
    { numRuns: 200 },
  )
  expect(smaller).toBeGreaterThan(5)
  expect(refused).toBeGreaterThan(0)
})

test('one picture that can’t be drawn smaller doesn’t cost the others the file (U2-9j)', async () => {
  const [a, b] = [testId(), testId()]
  const { redraw, ...others } = tools({ [a]: 100, [b]: 9_000 })
  const broken: PictureTools = {
    ...others,
    redraw: (blob, wide) =>
      blob.size === 100 ? Promise.reject(new Error('damaged')) : redraw(blob, wide),
  }
  const got = await picturesOf([item(a), item(b)], broken, 3_000)
  expect(got).toMatchObject({ smaller: true, missing: 0 })
  expect(got.pictures.size).toBe(2)
})
