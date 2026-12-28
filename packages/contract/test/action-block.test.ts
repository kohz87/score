import fc from 'fast-check'
import { expect, test } from 'vitest'
import { shownActions } from '../src/action-block.ts'

const ask = { action: 'ask', to: 'birch', question: 'Look at it.' }
const block = (value: unknown) => `\`\`\`score-action\n${JSON.stringify(value)}\n\`\`\``

test('a reply is shown without its block, and with what it asks for', () => {
  const reply = `Here it is.\n\n${block(ask)}\nThanks.`
  expect(shownActions(reply, false)).toEqual({ before: 'Here it is.', actions: [ask], after: 'Thanks.' }) // prettier-ignore
  expect(shownActions(block([ask, ask]), false)).toEqual({ before: '', actions: [ask, ask], after: '' }) // prettier-ignore
})
test('a block with which nothing was done stays to be seen', () => {
  for (const reply of [
    `${block(ask)}\n${block(ask)}`,
    block({ action: 'fly' }),
    'x ```score-action',
  ])
    // prettier-ignore
    expect(shownActions(reply, false)).toEqual({ before: reply, actions: [], after: '' })
})
test('while a block is written, no piece of it is shown', () => {
  const words = fc.string({ maxLength: 30 }).filter((text) => !text.includes('`'))
  fc.assert(
    fc.property(words, words, fc.nat(), (text, question, at) => {
      const reply = `${text}${block({ ...ask, question: `${question}.` })}`
      const cut = reply.slice(0, text.length + '```score-action'.length + (at % reply.length))
      const { before, after } = shownActions(cut, true)
      expect([before, after]).toEqual([text.trimEnd(), ''])
    }),
  )
})
