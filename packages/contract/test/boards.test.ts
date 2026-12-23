import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import * as contract from '../src/index.ts'
import {
  boardCases,
  boardChanged,
  boardChanges,
  boardIds,
  newImage,
  newItem,
  storedChange,
} from './schemas-cases-boards.ts'

describe.each(boardCases)('%s', (name, valid, invalid) => {
  const schema = contract[name]
  test('round-trips a valid JSON fixture', () => {
    expect(schema.parse(JSON.parse(JSON.stringify(valid)))).toEqual(valid)
  })
  test('rejects an invalid fixture', () => {
    expect(schema.safeParse(invalid).success).toBe(false)
  })
})

const request = (change: unknown, more: object = {}) =>
  contract.BoardChangesRequestSchema.safeParse({
    changes: [{ changeId: boardIds.change, change, ...more }],
  }).success

test('one of each kind of change is in the fixtures, and each goes there and back', () => {
  expect(boardChanges.map((change) => change.type)).toEqual(
    contract.BoardChangeSchema.options.map((option) => option.shape.type.value),
  )
  for (const change of boardChanges) {
    expect(contract.BoardChangeSchema.parse(JSON.parse(JSON.stringify(change)))).toEqual(change)
    expect(request(change), change.type).toBe(true)
  }
})

test('a new card lies on top, a new frame behind, and only front and back change that later', () => {
  const add = (kind: contract.BoardNewItem['kind']) =>
    contract.boardLayerOf({ type: 'add', item: { ...newItem, kind } }, 7)
  for (const kind of contract.BoardItemKindSchema.options)
    expect(add(kind), kind).toBe(kind === 'frame' ? -7 : 7)
  expect(contract.boardLayerOf({ type: 'layer', id: newItem.id, to: 'front' }, 7)).toBe(7)
  expect(contract.boardLayerOf({ type: 'layer', id: newItem.id, to: 'back' }, 7)).toBe(-7)
  for (const change of boardChanges)
    if (change.type !== 'add' && change.type !== 'layer')
      expect(contract.boardLayerOf(change, 7), change.type).toBeNull()
})

const box = fc.record({
  ...{ x: fc.nat({ max: 6 }), y: fc.nat({ max: 6 }) },
  ...{ w: fc.integer({ min: 1, max: 6 }), h: fc.integer({ min: 1, max: 6 }) },
})
type Placed = Pick<contract.BoardItem, 'kind' | 'x' | 'y' | 'w' | 'h' | 'layer' | 'within'>
const inside = (a: Placed, b: Placed) =>
  a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h

test('a new frame lies just above the topmost frame it is wholly in, and otherwise behind all', () => {
  const frames = { within: 0, behind: 0 }
  const acts = fc.array(
    fc.record({
      box,
      does: fc.constantFrom('frame', 'frame', 'sticky', 'front', 'back'),
      at: fc.nat(),
    }),
    { minLength: 15, maxLength: 40 },
  )
  fc.assert(
    fc.property(acts, (list) => {
      let items: Placed[] = []
      const order = () => [...items].sort(contract.compareBoardLayers)
      list.forEach(({ box: place, does, at }, index) => {
        const seq = index + 1
        const before = order()
        if (does === 'front' || does === 'back') {
          const card = items[at % (items.length || 1)]
          if (!card) return
          items = items.filter((one) => one !== card)
          items.push({ ...card, layer: does === 'front' ? seq : -seq, within: undefined })
          return
        }
        const kind = does as 'frame' | 'sticky'
        const change = { type: 'add', item: { ...newItem, ...place, kind } } as const
        const card: Placed = {
          ...{ ...place, kind, layer: contract.boardLayerOf(change, seq)! },
          within: contract.boardWithinOf(change, items),
        }
        const around = before.filter((one) => one.kind === 'frame' && inside(card, one))
        items.push(card)
        const now = order()
        // Nobody else changes places.
        expect(now.filter((one) => one !== card)).toEqual(before)
        const under = now[now.indexOf(card) - 1]
        if (kind === 'sticky') expect(now.at(-1)).toBe(card)
        else expect(under).toBe(around.at(-1))
        if (kind === 'frame') frames[under ? 'within' : 'behind'] += 1
      })
    }),
    { numRuns: 300 },
  )
  expect(Math.min(frames.within, frames.behind)).toBeGreaterThan(100)
})

test('frames in frames go 50 deep; a deeper one opens under the frame it is in', () => {
  const items: Placed[] = []
  for (let seq = 1; seq <= 60; seq++) {
    const change = { type: 'add', item: { ...newItem, kind: 'frame' } } as const
    const within = contract.boardWithinOf(change, items)
    expect(contract.BoardItemSchema.shape.within.safeParse(within).success, String(seq)).toBe(true)
    items.push({ ...change.item, layer: -seq, within })
  }
  expect([1, 50, 51, 60].map((at) => items[at - 1]!.within?.length ?? 0)).toEqual([0, 49, 50, 50])
  expect(contract.compareBoardLayers(items[51]!, items[50]!)).toBeLessThan(0)
  expect(contract.compareBoardLayers(items[51]!, items[49]!)).toBeGreaterThan(0)
})

test('no request names its author or its run, in any kind of change', () => {
  const by = { kind: 'agent', id: 'builder', name: 'Builder' }
  for (const extra of [
    { by },
    { runId: 'run-1' },
    { owner: by },
    { undoes: 1 },
    { layer: 9 },
    { within: [-1] },
  ]) {
    for (const change of boardChanges) {
      expect(request({ ...change, ...extra }), change.type).toBe(false)
      expect(request(change, extra), change.type).toBe(false)
    }
    expect(request({ type: 'add', item: { ...newItem, ...extra } })).toBe(false)
  }
})

test('the limits of a card hold at both ends', () => {
  const takes = (change: object) =>
    contract.BoardNewItemSchema.safeParse({ ...newItem, ...change }).success
  for (const [name, min, max] of [
    ['x', 0, 20_000],
    ['y', 0, 20_000],
    ['w', 20, 4_000],
    ['h', 20, 4_000],
  ] as const) {
    for (const value of [min, max]) expect(takes({ [name]: value }), `${name} ${value}`).toBe(true)
    for (const value of [min - 1, max + 1, min + 0.5, NaN, String(min)])
      expect(takes({ [name]: value }), `${name} ${value}`).toBe(false)
  }
  expect(takes({ text: 'x'.repeat(2_000) })).toBe(true)
  expect(takes({ text: 'x'.repeat(2_001) })).toBe(false)
  const self = { type: 'connect', id: boardIds.link, from: boardIds.first, to: boardIds.first }
  expect(request(self)).toBe(false)
})

test('an image names a file of Score and has the proportion of its picture; no other card names one (U2-8a)', () => {
  const takes = (item: object) => contract.BoardNewItemSchema.safeParse(item).success
  expect(takes(newImage)).toBe(true)
  expect(takes({ ...newImage, image: undefined })).toBe(false)
  for (const kind of ['sticky', 'box', 'frame'])
    expect(takes({ ...newImage, kind }), kind).toBe(false)
  for (const change of [{ h: 271 }, { w: 481 }, { w: 270, h: 480 }])
    expect(takes({ ...newImage, ...change }), JSON.stringify(change)).toBe(false)
  for (const mediaId of [
    'https://x.example/a.png',
    '../secret',
    'data:image/png;base64,AA',
    '',
    null,
  ])
    expect(takes({ ...newImage, image: { ...newImage.image, mediaId } }), String(mediaId)).toBe(
      false,
    )
  for (const side of [0, -1, 0.5, 100_001, null])
    expect(takes({ ...newImage, image: { ...newImage.image, w: side } }), String(side)).toBe(false)
})

test('whatever width is asked for, an image fits the limits and is in proportion, and asking again changes nothing (U2-8a)', () => {
  const side = fc.oneof(fc.integer({ min: 1, max: 100_000 }), fc.integer({ min: 1, max: 500 }))
  fc.assert(
    fc.property(side, side, fc.double({ min: -100, max: 9_000, noNaN: true }), (w, h, wide) => {
      const image = { ...newImage.image, w, h }
      const size = contract.boardImageSize(image, wide)
      expect(contract.BoardNewItemSchema.safeParse({ ...newImage, image, ...size }).success).toBe(
        true,
      )
      expect(contract.boardImageSize(image, size.w)).toEqual(size)
      // To the pixel, but for a picture that no size on a board can be in proportion to.
      if (w <= 199 * h && h <= 199 * w)
        expect(Math.abs(size.h - (size.w * h) / w)).toBeLessThanOrEqual(0.5 + 1e-6)
    }),
    { numRuns: 1_000 },
  )
})

test('50 changes are taken at once and 51 are not, in a request and in an event', () => {
  const many = (count: number) =>
    Array.from({ length: count }, () => ({ changeId: boardIds.change, change: boardChanges[0] }))
  const event = (count: number) => ({
    ...boardChanged,
    changes: Array.from({ length: count }, () => storedChange),
  })
  for (const [count, taken] of [
    [50, true],
    [51, false],
  ] as const) {
    expect(
      contract.BoardChangesRequestSchema.safeParse({ changes: many(count) }).success,
      `${count} asked`,
    ).toBe(taken)
    expect(contract.BoardChangedSchema.safeParse(event(count)).success, `${count} told`).toBe(taken)
  }
})

test('any text comes through as typed, but for U+0000 and half character pairs, and stays so', () => {
  fc.assert(
    fc.property(fc.string({ unit: 'binary', maxLength: 60 }), fc.boolean(), (typed, broken) => {
      const text = broken ? `${typed}\0\ud800` : typed
      const first = contract.BoardTextSchema.parse(text)
      expect(first).toBe(text.replaceAll('\0', '').toWellFormed())
      expect(contract.BoardTextSchema.parse(first)).toBe(first)
    }),
    { numRuns: 200 },
  )
})

test('a name is one line of 1 to 120 characters, and reading it again changes nothing', () => {
  fc.assert(
    fc.property(fc.string({ unit: 'binary', maxLength: 130 }), (typed) => {
      const read = contract.BoardNameSchema.safeParse(typed)
      if (!read.success) return
      expect(read.data).toMatch(/^[^\p{Cc}]{1,120}$/su)
      expect(contract.BoardNameSchema.parse(read.data)).toBe(read.data)
    }),
    { numRuns: 200 },
  )
  expect(contract.BoardNameSchema.parse(' Release\n2.4\tplan ')).toBe('Release 2.4 plan')
})
