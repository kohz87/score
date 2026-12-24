import type { Message } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { inShort, talkOf } from './talk-model.ts'

const message = fc.record({
  you: fc.boolean(),
  streaming: fc.boolean(),
  text: fc.constantFrom('', 'Done', '## Three steps\n\n- one\n- two', '`a` **b**'),
})
const asMessages = (all: { you: boolean; streaming: boolean; text: string }[]): Message[] =>
  all.map(({ you, streaming, text }, at) => ({
    ...{ id: `m${at}`, roomId: 'r', to: [], refs: [], createdAt: '2026-12-24T08:00:00.000Z' },
    author: you ? { kind: 'you' } : { kind: 'agent', agentId: 'builder' },
    ...{ streaming: streaming && !you, parts: text ? [{ kind: 'text', text }] : [] },
  }))

test('the line says it works exactly while a reply is written, and shows no answer from before the last question', () => {
  fc.assert(
    fc.property(fc.array(message, { maxLength: 8 }), (all) => {
      const messages = asMessages(all)
      const talk = talkOf(messages)
      const writes = messages.filter(({ streaming }) => streaming).map(({ id }) => id)
      if (writes.length) return void expect(talk).toEqual({ is: 'working', replies: writes })
      if (!messages.length) return void expect(talk).toBeNull()
      if (messages[0]!.author.kind === 'you') return void expect(talk).toEqual({ is: 'asked' })
      const asked = all.findIndex(({ you }) => you)
      const since = asked < 0 ? all : all.slice(0, asked)
      expect(talk).toEqual({
        ...{ is: 'answered', id: 'm0' },
        words: inShort(since.find(({ text }) => text)?.text ?? ''),
      })
    }),
  )
})

test('an answer is one line, not too long, and no word of it goes with the formatting', () => {
  expect(inShort('## Three steps\n\n- see [the plan](https://x.y/z)\n- `now`')).toBe(
    'Three steps see the plan now',
  )
  fc.assert(
    fc.property(fc.string({ unit: 'grapheme', maxLength: 600 }), (text) => {
      const short = inShort(text)
      expect(short).not.toMatch(/[\n\r]/)
      expect(Array.from(short).length).toBeLessThanOrEqual(241)
    }),
  )
  fc.assert(
    fc.property(fc.array(fc.stringMatching(/^[a-z_]{1,8}[a-z]$/), { maxLength: 20 }), (all) => {
      const plain = all.filter((word) => !word.includes('__'))
      expect(inShort(plain.join('\n- '))).toBe(plain.join(' '))
    }),
  )
})
