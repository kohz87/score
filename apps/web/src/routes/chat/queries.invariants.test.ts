import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import type { StreamEvent } from '@score/contract'
import {
  agentsQuery,
  approvalsQuery,
  reduceMessages,
  roomsQuery,
  type MessagePageData,
} from './queries.ts'

// EG.8: the real reducers of the chat caches. An upsert, delete or update applied twice equals applied once (the
// registry's seq guard also drops a repeat, but a reducer that is idempotent on its own survives a resync overlap).
const ev = (type: string, data: unknown, seq = 1) =>
  ({ seq, ts: '2026-01-01T00:00:00.000Z', type, data }) as unknown as StreamEvent
const id = fc.constantFrom('r1', 'r2', 'r3')
const name = fc.constantFrom('alpha', 'beta', 'gamma')

type Rooms = Parameters<typeof roomsQuery.reduce>[0]
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
// The snapshot comes from the server sorted by name; the reducer keeps it so.
const roomsState = (items: { id: string; kind: 'room' | 'direct'; name: string }[]) =>
  ({
    rooms: items.filter((r) => r.kind === 'room').sort(byName),
    directs: items.filter((r) => r.kind === 'direct').sort(byName),
    projects: [],
  }) as unknown as Rooms

describe('roomsQuery.reduce', () => {
  const room = fc.record({
    id,
    kind: fc.constantFrom('room', 'direct'),
    name,
    role: fc.constantFrom('normal', 'team'),
  })
  const state = fc.uniqueArray(
    fc.record({ id, kind: fc.constantFrom('room' as const, 'direct' as const), name }),
    { selector: (r) => r.id, maxLength: 3 },
  )
  test('room.upserted, room.deleted and room-project.upserted are idempotent (property-tested)', () => {
    fc.assert(
      fc.property(
        state,
        fc.oneof(
          room.map((r) => ev('room.upserted', r)),
          id.map((i) => ev('room.deleted', { id: i })),
          fc.record({ id, name }).map((p) => ev('room-project.upserted', p)),
        ),
        (items, event) => {
          const once = roomsQuery.reduce(roomsState(items), event)
          expect(roomsQuery.reduce(once, event)).toEqual(once)
        },
      ),
      { numRuns: 200 },
    )
  })
  test('rooms and directs stay sorted by name, and an id appears at most once in total', () => {
    fc.assert(
      fc.property(
        state,
        fc.array(
          room.map((r) => ev('room.upserted', r)),
          { maxLength: 8 },
        ),
        (items, events) => {
          const out = events.reduce(
            (acc, event) => roomsQuery.reduce(acc, event),
            roomsState(items),
          )
          for (const list of [out.rooms, out.directs]) {
            const names = list.map((r) => r.name)
            expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
          }
          const ids = [...out.rooms, ...out.directs].map((r) => r.id)
          expect(new Set(ids).size).toBe(ids.length)
        },
      ),
      { numRuns: 200 },
    )
  })
})

describe('agent and approval lists', () => {
  test('agent.updated is idempotent and never changes the list length except to add a new id', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.record({ id, name }), { selector: (a) => a.id, maxLength: 3 }),
        fc.record({ id, name }),
        (items, agent) => {
          const event = ev('agent.updated', agent)
          const reduce = agentsQuery.reduce as unknown as (
            d: unknown[],
            e: StreamEvent,
          ) => { id: string }[]
          const once = reduce(items, event)
          expect(reduce(once, event)).toEqual(once)
          expect(once.length).toBe(
            items.some((a) => a.id === agent.id) ? items.length : items.length + 1,
          )
        },
      ),
      { numRuns: 200 },
    )
  })
  test('approval.requested and approval.updated are idempotent and keep one entry per id, newest first', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.record({ id }), { selector: (a) => a.id, maxLength: 3 }),
        id,
        fc.constantFrom('approval.requested', 'approval.updated'),
        (items, approvalId, type) => {
          const event = ev(type, { id: approvalId })
          const reduce = approvalsQuery.reduce as unknown as (
            d: unknown[],
            e: StreamEvent,
          ) => { id: string }[]
          const once = reduce(items, event)
          expect(reduce(once, event)).toEqual(once)
          expect(once[0]!.id).toBe(approvalId)
          expect(new Set(once.map((a) => a.id)).size).toBe(once.length)
        },
      ),
      { numRuns: 200 },
    )
  })
})

describe('reduceMessages', () => {
  const message = (messageId: string, text = 'hi') => ({
    id: messageId,
    parts: [{ kind: 'text', text }],
    author: { kind: 'agent' },
    streaming: true,
  })
  const page = (ids: string[]) =>
    ({
      items: ids.map((m) => message(m)),
      nextCursor: null,
      typing: {},
    }) as unknown as MessagePageData
  const pageIds = fc.uniqueArray(fc.constantFrom('m1', 'm2', 'm3', 'm4'), { maxLength: 4 })
  const events = (messageId: string): StreamEvent[] => [
    ev('message.created', { ...message(messageId), roomId: 'room', author: { kind: 'agent' } }),
    ev('message.deleted', { roomId: 'room', messageId }),
    ev('message.updated', {
      roomId: 'room',
      messageId,
      parts: [{ kind: 'text', text: 'edited' }],
      editedBy: 'you',
    }),
    ev('message.completed', { roomId: 'room', messageId, parts: [{ kind: 'text', text: 'done' }] }),
    ev('typing', { roomId: 'room', agentId: 'lead', text: 'x' }),
    ev('typing', { roomId: 'room', agentId: 'lead', text: null }),
  ]

  test('created, deleted, updated, completed and typing events are idempotent (property-tested)', () => {
    fc.assert(
      fc.property(pageIds, fc.constantFrom('m1', 'm2', 'm5'), (ids, messageId) => {
        for (const event of events(messageId)) {
          const once = reduceMessages(page(ids), event, 'room', true)
          expect(reduceMessages(once, event, 'room', true), event.type).toEqual(once)
        }
      }),
      { numRuns: 100 },
    )
  })

  test('an event for another room never changes the page', () => {
    for (const event of events('m1')) {
      const before = page(['m1', 'm2'])
      expect(reduceMessages(before, event, 'elsewhere', true)).toBe(before)
    }
  })

  test('message.created leaves exactly one copy of its id, in front (property-tested)', () => {
    fc.assert(
      fc.property(pageIds, fc.constantFrom('m1', 'm2', 'm5'), (ids, messageId) => {
        const out = reduceMessages(page(ids), events(messageId)[0]!, 'room', true)
        expect(out.items.filter((m) => m.id === messageId)).toHaveLength(1)
        expect(out.items[0]!.id).toBe(messageId)
      }),
      { numRuns: 100 },
    )
  })

  test('CHARACTERISATION: message.delta appends, so it is NOT idempotent on its own and relies on the registry seq guard', () => {
    const delta = ev('message.delta', { roomId: 'room', messageId: 'm1', append: '!' })
    const once = reduceMessages(page(['m1']), delta, 'room', true)
    const twice = reduceMessages(once, delta, 'room', true)
    expect(JSON.stringify(twice)).not.toBe(JSON.stringify(once))
  })
})
