import type { Message, RoomVersion } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { makeMessage } from '../room/room-test-utils.tsx'
import { goneFrom, withEdited } from './use-message-edits.tsx'

const seed = Number(process.env['FC_SEED'] ?? 20261223)
const time = (n: number) => new Date(Date.UTC(2026, 9, 24, 9, 0, n)).toISOString()
const message = (n: number, over: Partial<Message> = {}) =>
  makeMessage({ id: `m-${n}`, createdAt: time(n), ...over })
const version = (over: Partial<RoomVersion>): RoomVersion =>
  ({ anchorId: 'm-3', mode: 'edit', replacedBy: null, ...over }) as RoomVersion

test('every message being edited is in the list exactly once, at its time, and nothing else is moved, lost or added', () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.nat(40), { maxLength: 12 }),
      fc.uniqueArray(fc.nat(40), { maxLength: 2 }),
      (there, edited) => {
        const items = there.sort((a, b) => a - b).map((n) => message(n))
        const shown = withEdited(
          items,
          edited.map((n) => message(n)),
        )
        const all = [...new Set([...there, ...edited])].sort((a, b) => a - b)
        expect(shown.map((item) => item.id)).toEqual(all.map((n) => `m-${n}`))
        for (const item of items) expect(shown).toContain(item)
        if (edited.every((n) => there.includes(n))) expect(shown).toBe(items)
      },
    ),
    { seed, numRuns: 300 },
  )
})

test('what became of the message under the edit', () => {
  const mine = message(3)
  const rest = [message(1), message(5)]
  expect(goneFrom(mine, [message(1), mine], [], false)).toBeNull()
  expect(goneFrom(mine, [message(3, { editedBy: 'm-9' })], [], false)).toBe('changed')
  expect(goneFrom(mine, rest, [], false)).toBe('removed')
  // Taken back by a correction: not posted yet, or posted from elsewhere.
  expect(goneFrom(mine, rest, [version({})], false)).toBeNull()
  expect(goneFrom(mine, rest, [version({ replacedBy: 'm-9' })], false)).toBe('changed')
  // Deleting is not correcting.
  expect(goneFrom(mine, rest, [version({ mode: 'delete' })], false)).toBe('removed')
  // Older than what is loaded: nobody said it is gone. Within the loaded part it is.
  expect(goneFrom(mine, [message(4)], [], true)).toBeNull()
  expect(goneFrom(mine, [], [], true)).toBeNull()
  expect(goneFrom(mine, rest, [], true)).toBe('removed')
})
