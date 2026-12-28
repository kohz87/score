import { GoalOrdersSchema, type GoalPart } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  dayWords,
  filledFrom,
  letStart,
  listOf,
  nextAt,
  ordersOf,
  takeOff,
} from './goal-form-model.ts'
import { madeUpGoal } from './goal-test-helpers.tsx'
import { endWords, evidence, partTree, roundWords, type PartNode } from './goal-words.ts'

const { orders, offers } = madeUpGoal()
const ids = offers.agents.map(({ agentId }) => agentId)

test('the tree shows every part once, whatever stands in the data', () => {
  const id = fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f')
  const parts = fc.uniqueArray(
    fc.record({ id, parentId: fc.option(id), own: fc.boolean() }).map((some): GoalPart => ({
      ...{ agentId: 'x', name: 'x', words: '', state: 'working', waitsFor: null, chat: null },
      ...some,
    })),
    { selector: (part) => part.id },
  )
  const all = (nodes: PartNode[]): string[] =>
    nodes.flatMap(({ part, below }) => [part.id, ...all(below)])
  fc.assert(
    fc.property(parts, (parts) => {
      expect(all(partTree(parts)).sort()).toEqual(parts.map((part) => part.id).sort())
    }),
  )
})

test('whatever is typed, what is sent is a card that the server can read', () => {
  const now = new Date(2026, 9, 24, 12, 0)
  const later = new Date(2026, 9, 24, 13, 0).toISOString()
  const end = fc.constantFrom(
    ...(['rounds', 'time', 'me'] as const).map(
      (kind) =>
      kind === 'rounds' ? { kind, rounds: 7 } : kind === 'time' ? { kind, at: later } : { kind }, // prettier-ignore
    ),
  )
  const typed = fc.oneof(fc.string(), fc.integer().map(String))
  const time = fc.oneof(
    fc.string(),
    fc.tuple(fc.nat(23), fc.nat(59)).map((two) => two.map((n) => String(n).padStart(2, '0')).join(':')), // prettier-ignore
  )
  fc.assert(
    fc.property(end, typed, time, (end, rounds, time) => {
      const sent = ordersOf({ orders: { ...orders, end }, rounds, time }, now)
      expect(GoalOrdersSchema.parse(sent)).toEqual(sent)
      // Read again and sent again it is the same: a card at rest is not saved over and over.
      expect(ordersOf(filledFrom(sent), now)).toEqual(sent)
      if (sent.end.kind === 'time' && nextAt(time, now)) {
        const ahead = Date.parse(sent.end.at) - now.getTime()
        expect(ahead).toBeGreaterThan(0)
        expect(ahead).toBeLessThanOrEqual(25 * 3_600_000)
      }
    }),
  )
})

test('somebody always starts, nobody is on the list twice, and who started before stays', () => {
  const step = fc.record({ act: fc.constantFrom('start', 'off', 'add'), id: fc.constantFrom(...ids) }) // prettier-ignore
  fc.assert(
    fc.property(fc.array(step), (steps) => {
      let card = orders
      for (const { act, id } of steps) {
        const before = listOf(card, offers).map(({ agentId }) => agentId)
        if (act === 'start') card = letStart(card, id)
        else if (act === 'off') card = takeOff(card, id)
        else if (!before.includes(id)) card = { ...card, added: [...card.added, id] }
        const list = listOf(card, offers)
        expect(list.filter(({ starts }) => starts)).toHaveLength(1)
        expect(new Set(list.map(({ agentId }) => agentId)).size).toBe(list.length)
        if (act === 'start') expect(list.map(({ agentId }) => agentId)).toEqual(expect.arrayContaining(before)) // prettier-ignore
      }
    }),
  )
})

test('an address is no name, and a name is read with capitals', () => {
  const on = (text: string) => listOf({ ...orders, text }, offers).map(({ agentId }) => agentId)
  expect(on('Write to me@reviewer.example')).toEqual(['builder'])
  expect(on('Then @Reviewer looks')).toEqual(['builder', 'reviewer'])
  for (const text of [
    'Run `make @reviewer`',
    '```\n@reviewer\n```',
    'https://a.example/@reviewer',
    'é@reviewer',
    '\\@reviewer',
  ])
    // prettier-ignore
    expect(on(text), text).toEqual(['builder'])
})

test('a time that isn’t today’s says its day', () => {
  const now = new Date()
  const at = (days: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 18, 0).toISOString()
  expect([0, 1].map((days) => dayWords(at(days), now))).toEqual(['today', 'tomorrow'])
  expect(dayWords(at(3), now)).toMatch(/^on .*\d/)
  const words = [0, 1].map((days) => endWords({ kind: 'time', at: at(days) }))
  expect(words[0]).not.toContain('today')
  expect(words[1]).toBe(`${words[0]} tomorrow`)
})

test('nobody’s own word reads as a tick', () => {
  const line = { id: 'a', kind: 'see', words: 'x', by: 'Atlas', round: 2, note: null } as const
  expect(evidence({ ...line, state: 'says' })).toBe('Atlas says so in round 2')
  expect(evidence({ ...line, state: 'met' })).toBe('Atlas saw it in round 2')
  expect(roundWords({ round: 2, end: { kind: 'me' } })).toBe('Round 2, until you stop it')
})
