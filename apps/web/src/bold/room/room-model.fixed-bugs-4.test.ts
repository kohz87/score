import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { Approval, Job } from '@score/contract'
import {
  approvalInRoom,
  approvalNeedsYou,
  approvalPointerSet,
  reportBackWaiting,
  roomApprovals,
} from './room-model.ts'

// 11.4b rounds 3 and lead fixes (2026-10-24): an approval names every room its run touched, and a room's Needs-you
// strip shows the ones that name it (or no room at all). 11.6b: a closed job asks nothing.
const roomId = fc.stringMatching(/^room_[a-z0-9]{1,6}$/)
const roomRefs = fc.array(roomId, { maxLength: 4 })
const refsOf = (rooms: string[], extra: boolean) => [
  ...rooms.map((id) => ({ kind: 'room' as const, roomId: id })),
  ...(extra ? [{ kind: 'agent' as const, agentId: 'builder' }] : []),
]
const approval = (id: string, rooms: string[], open = true, extra = false): Approval =>
  ({
    id,
    phase: open ? 'human_pending' : 'resolved',
    delivery: 'intent',
    decision: null,
    status: 'pending',
    refs: refsOf(rooms, extra),
  }) as unknown as Approval

test('an approval is in a room when it names that room among others, or names none', () => {
  fc.assert(
    fc.property(roomRefs, roomId, fc.boolean(), (rooms, here, extra) => {
      const a = approval('a1', rooms, true, extra)
      expect(approvalInRoom(a, here)).toBe(rooms.length === 0 || rooms.includes(here))
    }),
  )
})

test('an approval touching two rooms shows in both, not only in the first it names', () => {
  fc.assert(
    fc.property(roomId, roomId, (a, b) => {
      fc.pre(a !== b)
      const both = approval('a1', [a, b])
      expect(approvalInRoom(both, a)).toBe(true)
      expect(approvalInRoom(both, b)).toBe(true)
    }),
  )
})

test('the strip keeps open approvals that name the room, and drops every other room’s', () => {
  fc.assert(
    fc.property(
      fc.array(fc.tuple(roomRefs, fc.boolean()), { maxLength: 8 }),
      roomId,
      (specs, here) => {
        const all = specs.map(([rooms, open], i) => approval(`a${i}`, rooms, open))
        const shown = roomApprovals(all, here)
        const expected = all.filter((a) => approvalNeedsYou(a) && approvalInRoom(a, here))
        expect(shown).toEqual(expected)
        expect([...approvalPointerSet(all, here)]).toEqual(shown.map((a) => a.id))
        for (const a of shown)
          expect(
            a.refs.filter((r) => r.kind === 'room').length === 0 ||
              a.refs.some((r) => r.kind === 'room' && r.roomId === here),
          ).toBe(true)
      },
    ),
  )
})

test('a closed job never waits on the person to send its report back', () => {
  const state = fc.constantFrom('open', 'working', 'waiting_on_you', 'done', 'closed')
  const reportBack = fc.constantFrom(undefined, 'needs_ok', 'not_confirmed', 'sent', 'confirmed')
  fc.assert(
    fc.property(fc.array(fc.tuple(state, reportBack), { maxLength: 8 }), (specs) => {
      const jobs = specs.map(
        ([s, r], i) =>
          ({
            id: `job_${i}`,
            state: s,
            reportBack: r ? { state: r } : undefined,
          }) as unknown as Job,
      )
      const waiting = reportBackWaiting(jobs)
      for (const job of waiting) {
        expect(job.state).not.toBe('closed')
        expect(['needs_ok', 'not_confirmed']).toContain(job.reportBack?.state)
      }
      expect(waiting).toHaveLength(
        specs.filter(([s, r]) => s !== 'closed' && (r === 'needs_ok' || r === 'not_confirmed'))
          .length,
      )
    }),
  )
})
