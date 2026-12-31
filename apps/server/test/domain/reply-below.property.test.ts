import type { MessagePart } from '@score/contract'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { liveMessages, messageRead } from '../../src/domain/live-messages.ts'
import {
  appendRunMessage,
  completeRunMessage,
  liveActivityDraft,
} from '../../src/domain/message-runs.ts'
import type { DomainEventDraft } from '../../src/hub/ingest.ts'
import { openReplies, type Replies } from '../helpers/reply-below.ts'

// RB1-a (docs/invariants/v2-runtime.md): any mix of texts, steps, messages written and read, and any end of the turn.

let at: Replies
beforeEach(async () => {
  at = await openReplies()
})
afterEach(() => at.close())

type Move = { kind: 'text' | 'step' | 'end' | 'ask' | 'restart' | 'read'; many?: number }
const move: fc.Arbitrary<Move> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom<Move>({ kind: 'text' }, { kind: 'step' }) },
  { weight: 3, arbitrary: fc.constant<Move>({ kind: 'ask' }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('read' as const), many: fc.integer({ min: 1, max: 3 }) }) }, // prettier-ignore
  { weight: 1, arbitrary: fc.constantFrom<Move>({ kind: 'end' }, { kind: 'restart' }) },
)
const ends = fc.constantFrom('completed', 'cancelled', 'failed', 'interrupted')

/** What an open page has, from the events alone. */
function follow() {
  const shown = new Map<string, { parts: MessagePart[]; streaming: boolean; goesOn: boolean }>()
  const take = (events: readonly DomainEventDraft[]) => {
    for (const { type, data } of events)
      if (type === 'message.created')
        shown.set(data.id, { parts: data.parts, streaming: data.streaming, goesOn: false })
      else if (type === 'message.deleted') shown.delete(data.messageId)
      else if (type === 'message.delta') {
        const one = shown.get(data.messageId)!
        const text = one.parts.findLast((part) => part.kind === 'text')
        one.parts = text
          ? one.parts.map((part) => (part === text ? { ...text, text: text.text + data.append } : part))
          : [...one.parts, { kind: 'text', text: data.append }]
      } else if (type === 'message.updated') {
        const one = shown.get(data.messageId)!
        if (data.parts) one.parts = data.parts
        if (data.goesOn !== undefined) one.goesOn = data.goesOn
      } else if (type === 'message.completed') {
        const one = shown.get(data.messageId)!
        Object.assign(one, { streaming: false, goesOn: data.goesOn === true })
        if (data.parts) one.parts = data.parts
      }
  } // prettier-ignore
  return { shown, take }
}

test('what is written after a message was read stands after it; nothing is lost, doubled or empty', async () => {
  let parted = 0
  await fc.assert(
    fc.asyncProperty(fc.array(move, { maxLength: 24 }), ends, async (moves, status) => {
      const { runId, turnId, ask, tool, endTools, reopen } = await at.turn()
      const page = follow()
      const write = (apply: Parameters<Replies['write']>[0]) => page.take(at.write(apply))
      page.take(at.opening())
      /** In the order it happened. */
      const happened: string[] = []
      const written: string[] = []
      let n = 0
      for (const one of moves) {
        n += 1
        if (one.kind === 'text') {
          written.push(`text-${n}.`)
          happened.push(`text-${n}.`)
          write((sqlite, now) => appendRunMessage(sqlite, runId, `text-${n}.\n\n`, now, { whole: true }))
        } else if (one.kind === 'step') {
          written.push(`step-${n}.`)
          happened.push(`step-${n}.`)
          write((sqlite) => [...tool(sqlite, n, `step-${n}.`), ...liveActivityDraft(sqlite, runId)])
        } else if (one.kind === 'end')
          write((sqlite) => {
            endTools(sqlite)
            return liveActivityDraft(sqlite, runId)
          })
        else if (one.kind === 'ask') page.take(await ask(`question-${n}.`))
        else if (one.kind === 'restart') reopen()
        else {
          const waiting = at.read((sqlite) => liveMessages(sqlite, turnId)).slice(0, one.many)
          for (const question of waiting) {
            happened.push(question.input)
            write((sqlite, now) => messageRead(sqlite, turnId, question, now))
          }
        }
      } // prettier-ignore
      write((sqlite, now) => {
        endTools(sqlite)
        return completeRunMessage(sqlite, runId, now, { status, output: written.findLast((one) => one.startsWith('text')) ?? null, reply: null })
      }) // prettier-ignore

      const chat = at.chat()
      const all = JSON.stringify(chat.map(({ parts }) => parts))
      // Once each, and in the message where it belongs.
      for (const one of written) expect(all.split(one).length - 1, one).toBe(1)
      const place = (words: string) => chat.findIndex(({ parts }) => JSON.stringify(parts).includes(words)) // prettier-ignore
      for (const [index, question] of happened.entries())
        if (question.startsWith('question'))
          for (const [other, words] of happened.entries())
            if (!words.startsWith('question'))
              if (other > index) expect(place(words), `${words} after ${question}`).toBeGreaterThan(place(question)) // prettier-ignore
      const replies = chat.filter(({ author }) => author.kind === 'agent')
      parted += replies.length > 1 ? 1 : 0
      for (const reply of replies) {
        expect(reply.streaming).toBe(false)
        // The first of a turn that said nothing at all is as it always was.
        if (replies.length > 1) expect(reply.parts).not.toEqual([])
        expect(JSON.stringify(reply.parts)).not.toContain('"running"')
        expect(reply.goesOn === true).toBe(reply !== replies.at(-1))
      }
      // The turn is where its newest part is, and the last thing read has something below it.
      expect(at.newest(turnId)).toBe(replies.at(-1)!.id)
      const lastRead = happened.findLast((one) => one.startsWith('question'))
      if (lastRead) expect(place(lastRead)).toBeLessThan(chat.indexOf(replies.at(-1)!))
      // A page that was open all the while shows the same as one that is loaded now.
      expect(
        replies.map(({ id }) => page.shown.get(id)),
        'the open page',
      ).toEqual(
        replies.map(({ parts, streaming, goesOn }) => ({ parts, streaming, goesOn: goesOn === true })),
      ) // prettier-ignore
      expect([...page.shown.keys()].filter((id) => id.startsWith('reply:')).sort()).toEqual(
        replies.map(({ id }) => id).sort(),
      )
    }),
    { numRuns: 60 },
  )
  expect(parted).toBeGreaterThan(10)
}, 120_000)

test('a label above and its value below the message: the value is still hidden', async () => {
  const { runId, turnId, ask } = await at.turn()
  const say = (text: string) =>
    at.write((sqlite, now) => appendRunMessage(sqlite, runId, text, now, { whole: true }))
  say('The key you asked for is api_key:')
  await ask('question')
  const [question] = at.read((sqlite) => liveMessages(sqlite, turnId))
  at.write((sqlite, now) => messageRead(sqlite, turnId, question!, now))
  say(' s3cr3tvalue1234567890abcdef\n\n')
  say('And that is all.\n\n')
  at.write((sqlite, now) => completeRunMessage(sqlite, runId, now, { reply: null }))
  const text = JSON.stringify(at.chat().map(({ parts }) => parts))
  expect(text).not.toContain('s3cr3tvalue')
  expect(text).toContain('The key you asked for is api_key:')
  expect(text).toContain('And that is all.')
  expect(text.split('api_key').length - 1).toBe(1)
})
