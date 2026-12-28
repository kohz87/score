import { shownActions } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { plainPiece, plainReply } from '../../src/domain/exchanges/plain-reply.ts'

// The block by which a coding agent hands work on isn't for people: neither the phone app nor Telegram gets it.

const FENCE = '```'
const block = (value: unknown) => `${FENCE}score-action\n${JSON.stringify(value)}\n${FENCE}`
const GOOD = block({ action: 'review', to: 'birch', note: 'Ready for a look.' })

test('the words stay and the block goes; alone, what it says is told', () => {
  expect(plainReply(`Done.\n\n${GOOD}`)).toBe('Done.')
  expect(plainReply(`Done.\n\n${GOOD}\n\nMore.`)).toBe('Done.\n\nMore.')
  expect(plainReply(GOOD)).toBe('Ready for a look.')
  const asks = [{ action: 'ask', to: 'birch', question: 'One?' }, { action: 'ask', to: 'cedar', question: 'Two?' }] // prettier-ignore
  expect(plainReply(block(asks))).toBe('One?\n\nTwo?')
  expect(plainReply(block({ action: 'reply', text: 'Yes.' }))).toBe('Yes.')
  // Nothing was done with it, so it stays to be read, as on Score's pages.
  const bad = `Done.\n\n${FENCE}score-action\n{\n${FENCE}`
  expect(plainReply(bad)).toBe(bad)
  const code = `Run \`it\`:\n${FENCE}sh\nmake\n${FENCE}`
  expect(plainReply(code)).toBe(code)
})

test('however a reply is cut into pieces, a phone never has a sign of the block, and misses none of the words', () => {
  const words = fc.constantFrom(
    '',
    'Done.',
    'A `name`.',
    `${FENCE}sh\nmake\n${FENCE}`,
    'So ``',
    'é😀 ',
  )
  const cuts = fc.array(fc.nat(200), { maxLength: 25 })
  fc.assert(
    fc.property(words, fc.boolean(), words, cuts, fc.nat(25), (before, has, after, at, joins) => {
      const reply = has ? `${before}\n\n${GOOD}\n\n${after}` : before + after
      const edges = [...new Set([0, ...at.filter((n) => n < reply.length), reply.length])].sort((a, b) => a - b) // prettier-ignore
      let phone = ''
      edges.slice(1).forEach((to, n) => {
        // It opens the chat in the middle and has what the message says by then.
        if (n === joins) phone = plainReply(reply.slice(0, edges[n]), true)
        phone += plainPiece(reply.slice(0, to), reply.slice(edges[n], to))
        expect(phone).toBe(plainReply(reply.slice(0, to), true))
        expect(phone).not.toContain('```s' + 'c')
      })
      const { before: first, after: last } = shownActions(reply, false)
      const plain = (text: string) => text.replace(/\s+/g, ' ').trim()
      if (has) expect(plain(phone)).toBe(plain(`${first}\n\n${last}`))
      else expect(reply.startsWith(phone) && reply.length - phone.length <= 3).toBe(true)
    }),
  )
})

test('a piece that is told late is told as it is, or not at all once there is a block', () => {
  expect(plainPiece('One two three', 'One ')).toBe('One ')
  expect(plainPiece(`One\n\n${GOOD}`, 'One')).toBeNull()
})
