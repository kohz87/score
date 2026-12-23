import fc from 'fast-check'
import { expect, test } from 'vitest'
import { whoIsHere } from '../../src/domain/exchanges/who-is-here.ts'
import { insertRoom } from '../../src/domain/rooms.ts'
import { db, installExchangesHarness, tick } from './exchanges-helpers.ts'

// An agent was told its own id and the room's name, and could not say who else was there.

installExchangesHarness()

const agent = (id: string, detail: object) =>
  db.sqlite
    .prepare('INSERT OR REPLACE INTO agents_proj (id, detail) VALUES (?, ?)')
    .run(id, JSON.stringify(detail))
let count = 0
function place(kind: 'room' | 'direct', leadAgentId: string, members: string[]): string {
  const id = `place-${++count}`
  insertRoom(db.sqlite, { id, name: `#${id}`, kind, leadAgentId, members }, tick())
  return id
}

test('names every other member with its name and role, and says who leads', () => {
  agent('builder', { name: 'Bob', role: 'Builds\n  things' })
  agent('reviewer', { name: 'Reviewer', role: '' })
  const id = place('room', 'builder', ['builder', 'reviewer', 'designer'])
  expect(whoIsHere(db.sqlite, id, 'reviewer')).toBe(
    'In this room besides you: the person, and these agents: builder (Bob, Builds things, leads this room); designer.',
  )
  expect(whoIsHere(db.sqlite, id, 'builder')).toBe(
    'In this room besides you: the person, and these agents: reviewer; designer. You lead this room.',
  )
})

test('alone in a room it is told so', () => {
  const id = place('room', 'builder', ['builder'])
  expect(whoIsHere(db.sqlite, id, 'builder')).toBe(
    'In this room besides you: only the person, no other agent. You lead this room.',
  )
})

test('in a one-to-one chat it learns the team, without removed agents, and that nobody else reads along', () => {
  const id = place('direct', 'builder', ['builder'])
  agent('builder', { name: 'Builder' })
  expect(whoIsHere(db.sqlite, id, 'builder')).toContain("You are the team's only agent.")
  agent('reviewer', { name: 'Reviewer', role: 'Checks' })
  agent('designer', { name: 'Designer', lifecycle: { state: 'removed' } })
  const told = whoIsHere(db.sqlite, id, 'builder')
  expect(told).toContain('no other agent reads it')
  expect(told).toContain('reviewer (Checks)')
  expect(told).not.toContain('designer')
})

test('for any room: one line, each other member named or counted once, itself never listed', () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.integer({ min: 100, max: 999 }), { minLength: 1, maxLength: 60 }),
      fc.nat(),
      fc.nat(),
      fc.string(),
      (numbers, mine, leads, role) => {
        const members = numbers.map((n) => `agent-${n}`)
        const me = members[mine % members.length]!
        const lead = members[leads % members.length]!
        agent(members[0]!, { name: 'First', role: role.replaceAll('agent-', '') })
        const told = whoIsHere(db.sqlite, place('room', lead, members), me)
        const named = [...told.matchAll(/(?:: |; )(agent-\d{3})(?= \(|;|\.)/g)].map((m) => m[1]!)
        const more = Number(/; and (\d+) more/.exec(told)?.[1] ?? 0)
        expect(told).not.toContain('\n')
        expect(named).not.toContain(me)
        expect(new Set(named).size).toBe(named.length)
        expect(named.length + more).toBe(members.length - 1)
        expect(told.endsWith('You lead this room.')).toBe(lead === me)
      },
    ),
    { numRuns: 100 },
  )
})
