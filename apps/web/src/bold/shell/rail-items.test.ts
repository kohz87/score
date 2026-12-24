import fc from 'fast-check'
import { expect, test } from 'vitest'
import { viewOf } from '../bold-shell-model.ts'
import { phoneItems, RAIL_ITEMS, railGroups, type RailItem } from './rail-items.ts'

// RT.U1-1: grouping keeps every item once, in group order, for any subset of the items.
const itemArb: fc.Arbitrary<RailItem> = fc.record({
  view: fc.constantFrom(
    'home',
    'room',
    'agents',
    'code',
    'knowledge',
    'boards',
    'apps',
    'tasks',
    'workflows',
    'screens',
    'settings',
  ),
  label: fc.string({ maxLength: 12 }),
  to: fc.string({ maxLength: 12 }),
  group: fc.constantFrom(1, 2, 3, 4),
  phone: fc.boolean(),
}) as fc.Arbitrary<RailItem>

test('railGroups keeps every item exactly once and in group order, for any subset of items', () => {
  fc.assert(
    fc.property(fc.shuffledSubarray([...RAIL_ITEMS]), (items) => {
      const groups = railGroups(items)
      const flat = groups.flat()
      expect(flat).toHaveLength(items.length)
      expect(new Set(flat)).toEqual(new Set(items))
      const order = groups.map((group) => group[0]!.group)
      expect(order).toEqual([...order].sort((a, b) => a - b))
      for (const group of groups) {
        expect(group.length).toBeGreaterThan(0)
        expect(new Set(group.map((item) => item.group))).toEqual(new Set([group[0]!.group]))
      }
    }),
    { numRuns: 200 },
  )
})

test('railGroups keeps the input order inside a group, for arbitrary items', () => {
  fc.assert(
    fc.property(fc.array(itemArb, { maxLength: 12 }), (items) => {
      const groups = railGroups(items)
      for (const group of groups) {
        const positions = group.map((item) => items.indexOf(item))
        expect(positions).toEqual([...positions].sort((a, b) => a - b))
      }
      expect(groups.flat()).toHaveLength(items.length)
    }),
    { numRuns: 100 },
  )
})

test('the page of each destination, and what lies under it, marks that destination', () => {
  for (const { view, to } of RAIL_ITEMS) {
    expect(viewOf(to), to).toBe(view)
    if (to !== '/b') expect(viewOf(`${to}/one`), to).toBe(view)
  }
})

test('the shipped rail has the thirteen destinations in four groups, and the phone’s bar has three', () => {
  const groups = railGroups(RAIL_ITEMS)
  expect(groups.map((group) => group.map((item) => item.label))).toEqual([
    ['Home', 'Chats', 'Tasks', 'Workflows'],
    ['Code', 'Knowledge', 'Boards', 'Apps'],
    ['Screens', 'Agents', 'Reports'],
    ['Connectors', 'Settings'],
  ])
  const phone = (hasMain: boolean) => phoneItems(hasMain).map((item) => item.label)
  expect(phone(false)).toEqual(['Chats', 'Tasks', 'Screens'])
  expect(phone(true)).toEqual(['Home', 'Chats', 'Tasks'])
  expect(new Set(RAIL_ITEMS.map((item) => item.view)).size).toBe(RAIL_ITEMS.length)
})
