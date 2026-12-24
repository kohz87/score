import fc from 'fast-check'
import { expect, test } from 'vitest'
import { handOffWords } from './hand-off-words.ts'

// RT.U3-18: the step rows of agents that ask each other showed the raw JSON of the tool.

const nameOf = (id: string) => (id === 'mira-1' ? 'Mira' : id)
const says = (tool: string, args: object | string) =>
  handOffWords({ tool, args: typeof args === 'string' ? args : JSON.stringify(args) }, nameOf)

test('an ask, a hand-off and a review in words, by the agent’s name, else by what was written', () => {
  const line = (tool: string, args: object) => {
    const words = says(tool, args)!
    return `${words.verb} ${words.target}`
  }
  const question = 'What do you find?\nLook at the plan too.'
  expect(line('score_ask', { to: 'mira-1', question })).toBe('Asked Mira: What do you find?')
  expect(line('mcp__score__score_ask', { question, to: 'gone' })).toBe(
    'Asked gone: What do you find?',
  )
  expect(line('score_handoff', { to: 'mira-1', note: 'Go on.' })).toBe('Handed to Mira: Go on.')
  expect(line('score_review', { to: 'mira-1', note: 'The page' })).toBe(
    'Asked Mira to review: The page',
  )
  expect(line('score_send_back', { note: 'Fix it' })).toBe('Sent back: Fix it')
  expect(says('score_ask', { to: 'mira-1', question })!.whole).toBe(`Mira: ${question}`)
  for (const tool of ['terminal', 'constructor', 'score_search']) expect(says(tool, {})).toBeNull()
  expect(says('score_ask', '')).toBeNull()
})

test('wherever the JSON is cut, a row shows a beginning of the words and never JSON', () => {
  const text = fc.oneof(
    fc.string({ unit: 'grapheme', maxLength: 60 }),
    fc.constantFrom('"to":"other"', 'a \\ b', '\u0001 x', '{"question":"no"}', 'one\ntwo'),
  )
  fc.assert(
    fc.property(text, fc.nat(), (question, at) => {
      const json = JSON.stringify({ to: 'mira-1', question })
      const cut = json.slice(0, at % (json.length + 1))
      const words = says('score_ask', cut)
      if (words === null) {
        expect(cut).not.toContain('"to":"m')
        return
      }
      const [who, ...rest] = words.whole.split(': ')
      expect('Mira'.startsWith(who!) || 'mira-1'.startsWith(who!)).toBe(true)
      expect(question.trim().startsWith(rest.join(': '))).toBe(true)
      expect(words.target).not.toContain('\n')
    }),
    { numRuns: 500 },
  )
})
