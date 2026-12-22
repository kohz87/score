import { ENGINE_CAPABILITIES, type Engine } from '@score/contract'
import fc from 'fast-check'
import { beforeEach, expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { DIRECT_ONLY, joinsRooms } from '../../src/domain/room-agents.ts'
import { ensureTeamRoom, syncTeamRoomMembers, teamRoomId } from '../../src/domain/team-room.ts'
import { removeCodingAgent } from '../../src/runtimes/coding/store.ts'
import { migrated, NOW, storeAgent, storeProfile } from './engines-helpers.ts'
import { scoreCanNothing } from './score-can.ts'

scoreCanNothing()

// RT.R2-9, row R2.1: the everyone room holds exactly the agents whose engine may be in rooms, whatever came and went.

let db: ScoreDb
beforeEach(() => {
  db = migrated()
})

const IDS = ['a1', 'b2', 'c3', 'd4', 'e5', 'f6']
const engines = fc.array(fc.constantFrom<Engine>('hermes', 'codex', 'score'), {
  minLength: IDS.length,
  maxLength: IDS.length,
})
const at = fc.nat(IDS.length - 1)
const step = fc.oneof(
  fc.record({ kind: fc.constant('add' as const), at }),
  fc.record({ kind: fc.constant('remove' as const), at }),
  fc.record({ kind: fc.constant('lead' as const), at }),
  fc.record({ kind: fc.constant('sync' as const), at }),
  fc.record({ kind: fc.constant('start' as const), at }),
)

const reset = () =>
  db.sqlite.exec(
    'DELETE FROM jobs; DELETE FROM rooms; DELETE FROM agent_profiles; DELETE FROM coding_agents; DELETE FROM agents_proj;',
  )
const room = () => {
  const row = db.sqlite
    .prepare('SELECT members, lead_agent_id AS lead FROM rooms WHERE team_everyone = 1')
    .get() as { members: string; lead: string | null } | undefined
  return row && { members: JSON.parse(row.members) as string[], lead: row.lead }
}
const project = (id: string) =>
  db.sqlite
    .prepare('INSERT OR REPLACE INTO agents_proj (id, detail) VALUES (?, ?)')
    .run(id, JSON.stringify({ name: id }))

test('the everyone room holds exactly the agents that may join, and one that may not never leads it', () => {
  fc.assert(
    fc.property(engines, fc.array(step, { maxLength: 14 }), (team, steps) => {
      reset()
      const engine = (id: string) => team[IDS.indexOf(id)]!
      const live = new Set<string>()
      const gone = new Set<string>()
      let expected: string[] | undefined
      for (const { kind, at: index } of steps) {
        const id = IDS[index]!
        const joiners = () => [...live].filter((one) => engine(one) !== 'score').sort()
        if (kind === 'add' && !live.has(id) && !gone.has(id)) {
          if (engine(id) === 'codex') storeAgent(db, id, 'codex')
          if (engine(id) === 'score') storeProfile(db, id, 'score')
          project(id)
          live.add(id)
          syncTeamRoomMembers(db.sqlite, NOW)
          if (expected && joiners().length > 0) expected = joiners()
        } else if (kind === 'remove' && live.has(id)) {
          if (engine(id) === 'codex') removeCodingAgent(db.sqlite, id, NOW)
          db.sqlite.prepare('UPDATE agent_profiles SET removed_at = ? WHERE id = ?').run(NOW, id)
          db.sqlite.prepare('DELETE FROM agents_proj WHERE id = ?').run(id)
          live.delete(id)
          gone.add(id)
          syncTeamRoomMembers(db.sqlite, NOW, [id])
          if (expected) expected = joiners()
        } else if (kind === 'lead' && live.has(id) && joinsRooms(db.sqlite, id)) {
          // What the route allows.
          db.sqlite.prepare('UPDATE rooms SET lead_agent_id = ? WHERE team_everyone = 1').run(id)
        } else if (kind === 'sync') {
          syncTeamRoomMembers(db.sqlite, NOW)
          if (expected && joiners().length > 0) expected = joiners()
        } else if (kind === 'start') {
          ensureTeamRoom(db.sqlite, [...live], NOW)
          if (joiners().length > 0) expected = joiners()
        }
        expect(room()?.members).toEqual(expected)
        const lead = room()?.lead
        if (lead) expect(expected).toContain(lead)
      }
    }),
    { numRuns: 150 },
  )
})

test('a team of agents that may not join is like no team: no room is made, and one that exists stays as it is', () => {
  reset()
  storeProfile(db, 'a1', 'score')
  expect(ensureTeamRoom(db.sqlite, ['a1'], NOW)).toEqual([])
  expect(teamRoomId(db.sqlite)).toBeNull()
  ensureTeamRoom(db.sqlite, ['a1', 'b2'], NOW)
  expect(ensureTeamRoom(db.sqlite, ['a1'], NOW)).toEqual([])
  expect(room()?.members).toEqual(['b2'])
})

test('the contract’s table decides alone: with rooms on, the same calls let the agent in', () => {
  reset()
  storeProfile(db, 'a1', 'score')
  storeAgent(db, 'b2', 'claude-code')
  expect(joinsRooms(db.sqlite, 'a1')).toBe(false)
  // An engine that isn't run any more: its agents stay where they are.
  expect(joinsRooms(db.sqlite, 'b2')).toBe(true)
  const table = ENGINE_CAPABILITIES.score as { rooms: boolean }
  table.rooms = true
  try {
    ensureTeamRoom(db.sqlite, ['a1', 'b2'], NOW)
    expect(room()?.members).toEqual(['a1', 'b2'])
  } finally {
    table.rooms = false
  }
})

test('the sentence names one agent or several', () => {
  expect(DIRECT_ONLY(['builder'])).toBe('builder works in its Direct chat only for now.')
  expect(DIRECT_ONLY(['builder', 'designer'])).toBe(
    'builder and designer work in their Direct chats only for now.',
  )
  expect(DIRECT_ONLY(['lead', 'builder', 'designer'])).toBe(
    'lead, builder and designer work in their Direct chats only for now.',
  )
})
