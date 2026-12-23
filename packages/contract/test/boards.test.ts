import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import * as contract from '../src/index.ts'
import {
  boardCases,
  boardChanged,
  boardChanges,
  boardIds,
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

test('no request names its author or its run, in any kind of change', () => {
  const by = { kind: 'agent', id: 'builder', name: 'Builder' }
  for (const extra of [{ by }, { runId: 'run-1' }, { owner: by }, { undoes: 1 }, { layer: 9 }]) {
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
