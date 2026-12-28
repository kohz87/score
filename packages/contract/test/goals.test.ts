import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  goalCommand,
  goalMentions,
  goalNames,
  onlyUntouched,
  type GoalOrders,
} from '../src/index.ts'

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

test('the names in front of the command, and only those', () => {
  expect(goalNames('@Birch /model large @cedar-2 @birch /goal Ask @dune')).toEqual([
    'birch',
    'cedar-2',
  ])
  expect(goalNames('/model a@b /goal x')).toEqual([])
  expect(goalNames('Hello @birch')).toEqual([])
})

test('a name counts in plain words only, with a capital too', () => {
  const read = (text: string) => goalMentions(text, ['birch'])
  expect(read('Ask @Birch, then @nobody.')).toEqual({ mentions: ['birch'], unknownMentions: ['nobody'] }) // prettier-ignore
  for (const text of ['`@birch`', 'a@birch', 'https://x.example/@birch', '\\@birch'])
    expect(read(text).mentions, text).toEqual([])
})

test('a draft changes only what nobody wrote on since it was asked for', () => {
  const orders = fc.record({
    ...{ text: fc.constantFrom('a', 'b'), starts: fc.constantFrom('atlas', 'birch') },
    ...{
      added: fc.constantFrom<string[]>([], ['cedar']),
      screens: fc.constant({}),
      bring: fc.constantFrom<string[]>([], ['data.csv']),
      bringWithKeys: fc.constantFrom<string[]>([], ['.mcp.json']),
      stopEarly: fc.boolean(),
    },
    end: fc.constantFrom<GoalOrders['end']>({ kind: 'me' }, { kind: 'rounds', rounds: 3 }),
    ...{ goOnAfterReset: fc.boolean(), doneWhen: fc.constant<GoalOrders['doneWhen']>([]) },
    askFirst: fc.record({ look: fc.boolean(), packages: fc.boolean() }),
  })
  fc.assert(
    fc.property(orders, orders, orders, (asked, draft, now) => {
      const taken = onlyUntouched(asked, draft, now)
      for (const key of Object.keys(now) as (keyof GoalOrders)[]) {
        const touched = JSON.stringify(asked[key]) !== JSON.stringify(now[key])
        expect(taken[key]).toEqual(touched ? now[key] : draft[key])
      }
    }),
  )
})
