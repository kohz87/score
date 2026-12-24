import fc from 'fast-check'
import type { QueueItem } from '@score/contract'
import { expect, test } from 'vitest'
import { waitsBehind } from './WaitsBehind.tsx'

const queue = (...apps: string[]) => ({
  heldBy: ['card'],
  items: apps.map((app, n): QueueItem => {
    const source = { app, ref: `${n}`, title: null, triggerId: 'trg_1' }
    return { id: `q_${n}`, roomId: 'dm', title: 'A question', source, createdAt: '' }
  }),
})

test('a card says how many calls of which app wait behind it, and nothing when none do', () => {
  expect(waitsBehind(queue('Portal', 'Portal'), 'card')).toBe('2 more from Portal wait behind this')
  expect(waitsBehind(queue('Portal'), 'card')).toBe('1 more from Portal waits behind this')
  expect(waitsBehind(queue('Portal', 'Mail', 'Portal'), 'card')).toBe(
    '2 more from Portal and 1 from Mail wait behind this',
  )
  expect(waitsBehind(queue(), 'card')).toBeNull()
  expect(waitsBehind(undefined, 'card')).toBeNull()
  // Another card in the same chat: the person's own talk there holds up no call.
  expect(waitsBehind(queue('Portal'), 'other')).toBeNull()
})

test('its numbers add up to what waits', () => {
  fc.assert(
    fc.property(fc.array(fc.constantFrom('A', 'B', 'C'), { minLength: 1 }), (apps) => {
      const numbers = waitsBehind(queue(...apps), 'card')!.match(/\d+/g)!
      expect(numbers.reduce((sum, n) => sum + Number(n), 0)).toBe(apps.length)
    }),
  )
})
