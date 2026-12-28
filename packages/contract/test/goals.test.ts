import fc from 'fast-check'
import { expect, test } from 'vitest'
import { goalCommand } from '../src/index.ts'

// Decision 240, LW-g: one reading of /goal for the page and the server.

test('the word is a command at the start of a message, behind names and a model', () => {
  const front = fc.array(fc.constantFrom('@atlas', '@birch-2', '/model large-1', '\n', ' '), {
    maxLength: 4,
  })
  const word = fc.constantFrom('/goal', '/GOAL', '/Goal')
  fc.assert(
    fc.property(front, word, fc.string(), (front, word, rest) => {
      const before = front.map((piece) => `${piece} `).join('')
      expect(goalCommand(`${before}${word}`)).toBe('')
      expect(goalCommand(`${before}${word} ${rest}`)).toBe(rest.trim())
      expect(goalCommand(`${before}${word}\n${rest}`)).toBe(rest.trim())
      expect(goalCommand(`${before}Say ${word} ${rest}`)).toBeNull()
    }),
  )
  for (const text of [
    '/goals',
    '/goal-x',
    'goal',
    '//goal',
    '/goal:x',
    'What is /goal?',
    '`/goal`',
  ])
    expect(goalCommand(text), text).toBeNull()
})
