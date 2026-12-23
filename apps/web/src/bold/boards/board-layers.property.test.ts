import { compareBoardLayers } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { clipOf, freshClip } from './board-clip.ts'
import { addedTogether } from './board-group.ts'
import { modelOf } from './board-model.ts'
import { testCard, TestBoard } from './board-test-server.ts'
import { viewOf } from './board-view.ts'

// U2-9m: frames that overlap lie on each other after a paste as they did where they were copied.

const frame = fc.record({
  ...{ x: fc.nat(300), y: fc.nat(300) },
  ...{ w: fc.integer({ min: 20, max: 500 }), h: fc.integer({ min: 20, max: 500 }) },
})
const layer = fc.record({ at: fc.nat(), to: fc.constantFrom('front' as const, 'back' as const) })

test('overlapping frames keep their order through copy and paste, on any board', () => {
  let [overlapping, plain, sentBack] = [0, 0, 0]
  fc.assert(
    fc.property(
      fc.array(frame, { minLength: 2, maxLength: 7 }),
      fc.array(layer, { maxLength: 3 }),
      fc.array(frame, { maxLength: 3 }),
      (drawn, layers, there) => {
        const [server, other] = [new TestBoard(), new TestBoard('board-2')]
        const ids = drawn.map((box) => {
          const item = testCard({ ...box, kind: 'frame' })
          server.act({ type: 'add', item })
          return item.id
        })
        for (const { at, to } of layers)
          server.act({ type: 'layer', id: ids[at % ids.length]!, to })
        for (const box of there)
          other.act({ type: 'add', item: testCard({ ...box, kind: 'frame' }) })

        const clip = freshClip(
          clipOf(viewOf(modelOf(server.read())), new Set(ids)),
          { x: 250, y: 250 },
          [],
        )
        const pasted = addedTogether(modelOf(other.read()), clip)
        // On the screen at once as it is on the server afterwards.
        const seen = viewOf(pasted).items.toSorted((a, b) => a.rank - b.rank)
        for (const { status } of other.send(pasted.waiting).results) expect(status).toBe('applied')
        const lying = [...other.copy.items.values()].sort(compareBoardLayers)
        expect(seen.map(({ item }) => item.id)).toEqual(lying.map(({ id }) => id))
        if (pasted.waiting.length > clip.cards.length) sentBack += 1
        else plain += 1

        const rank = new Map(lying.map(({ id }, at) => [id, at]))
        clip.cards.forEach((one, at) => {
          for (const two of clip.cards.slice(at + 1)) {
            const apart =
              one.x >= two.x + two.w ||
              two.x >= one.x + one.w ||
              one.y >= two.y + two.h ||
              two.y >= one.y + one.h
            if (apart) continue
            overlapping += 1
            expect(rank.get(one.id)).toBeLessThan(rank.get(two.id)!)
          }
        })
      },
    ),
    { numRuns: 600 },
  )
  expect(overlapping).toBeGreaterThan(1_000)
  expect(plain).toBeGreaterThan(200)
  expect(sentBack).toBeGreaterThan(20)
})
