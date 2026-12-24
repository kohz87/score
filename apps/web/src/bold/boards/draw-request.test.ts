import fc from 'fast-check'
import { expect, test } from 'vitest'
import { aboutCards, drawRequest, NAMED } from './draw-request.ts'

const board = { id: '5f0c5a0e-6f0a-4c53-9a53-0d2b8f3c1a11', name: 'Release 2.4 plan' }

test('the message names the board as a person and as a tool knows it, then what was asked', () => {
  expect(drawRequest(board, ' Add the steps after launch\n')).toBe(
    "On the board 'Release 2.4 plan' (`5f0c5a0e-6f0a-4c53-9a53-0d2b8f3c1a11`): Add the steps after launch",
  )
})

test('a request of several lines stays as it was written', () => {
  expect(drawRequest(board, 'Add:\n- one\n- two')).toMatch(/: Add:\n- one\n- two$/)
})

test('the chosen cards go along by id and by how their texts begin, each in one line, and not too many', () => {
  expect(aboutCards([])).toBe('')
  fc.assert(
    fc.property(
      fc.array(fc.record({ id: fc.uuid(), text: fc.string({ unit: 'binary', maxLength: 300 }) }), {
        minLength: 1,
        maxLength: 60,
      }),
      (cards) => {
        const words = aboutCards(cards.map((card) => ({ ...card, kind: 'sticky' as const })))
        const lines = words.trim().split('\n')
        expect(lines).toHaveLength(1 + Math.min(cards.length, NAMED) + Number(cards.length > NAMED))
        cards.slice(0, NAMED).forEach(({ id }, at) => expect(lines[at + 1]).toContain(id))
        // A message may have 16 KiB; the person's own words need room too.
        expect(new TextEncoder().encode(words).length).toBeLessThan(12_000)
      },
    ),
  )
})
