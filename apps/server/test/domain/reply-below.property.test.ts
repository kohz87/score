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

/** `half`: words that Score holds back until more follows; a restart loses them, and what comes after them until the turn ends. */
type Move = { kind: 'text' | 'half' | 'step' | 'end' | 'ask' | 'restart' | 'read'; many?: number }
const move: fc.Arbitrary<Move> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.constantFrom<Move>({ kind: 'text' }, { kind: 'half' }, { kind: 'step' }),
  },
  { weight: 3, arbitrary: fc.constant<Move>({ kind: 'ask' }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('read' as const), many: fc.integer({ min: 1, max: 3 }) }) }, // prettier-ignore
  { weight: 2, arbitrary: fc.constantFrom<Move>({ kind: 'end' }, { kind: 'restart' }) },
)
/** Now and then the two that hardly come about by chance: a message that waits while another is read, and a restart in the middle of a word. */
const waits = (['ask', 'ask', 'read', 'text', 'read'] as const).map((kind) => ({ kind, many: 1 }))
const breaks: Move[] = [{ kind: 'half' }, { kind: 'restart' }]
const story = fc
  .array(fc.oneof({ weight: 12, arbitrary: move.map((one) => [one]) }, { weight: 1, arbitrary: fc.constantFrom<Move[]>(waits, breaks) }), { maxLength: 24 })
  .map((moves) => moves.flat()) // prettier-ignore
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

test('what is written after a message was read stands below it, what was written before stays above; nothing is lost, doubled or empty', async () => {
  const met = { parted: 0, lost: 0, waited: 0 }
  await fc.assert(
    fc.asyncProperty(story, ends, async (moves, status) => {
      const { runId, turnId, ask, tool, endTools, reopen } = await at.turn()
      const page = follow()
      const write = (apply: Parameters<Replies['write']>[0]) => page.take(at.write(apply))
      page.take(at.opening())
      /** In the order it happened. */
      const happened: string[] = []
      const written: string[] = []
      // What a restart may lose, and what it did.
      let held: string[] = []
      let holds = false
      let lost = false
      const gone = new Set<string>()
      const say = (words: string, whole: boolean) => {
        written.push(words)
        happened.push(words)
        if (lost) gone.add(words)
        holds = !whole
        held = whole ? [] : [...held, words]
        write((sqlite, now) =>
          appendRunMessage(sqlite, runId, whole ? `${words}\n\n` : words, now, { whole }),
        )
      }
      let n = 0
      for (const one of moves) {
        n += 1
        if (one.kind === 'text') say(`text-${n}.`, true)
        else if (one.kind === 'half') say(`half-${n}.`, false)
        else if (one.kind === 'step') {
          written.push(`step-${n}.`)
          happened.push(`step-${n}.`)
          write((sqlite) => [...tool(sqlite, n, `step-${n}.`), ...liveActivityDraft(sqlite, runId)])
        } else if (one.kind === 'end')
          write((sqlite) => {
            endTools(sqlite)
            return liveActivityDraft(sqlite, runId)
          })
        else if (one.kind === 'ask') {
          happened.push(`asked question-${n}.`)
          page.take(await ask(`question-${n}.`))
        } else if (one.kind === 'restart') {
          reopen()
          // The program's last words then take the place of all that stands in the newest part.
          const from = happened.findLastIndex((words) => words.startsWith('question'))
          if (holds)
            for (const words of happened.slice(from + 1)) if (!/^(asked|step)/.test(words)) gone.add(words)
          for (const words of held) gone.add(words)
          lost ||= holds
          held = []
        } else {
          const waiting = at.read((sqlite) => liveMessages(sqlite, turnId)).slice(0, one.many)
          // Shown above before the first of them is read.
          if (waiting.length > 0) held = []
          for (const question of waiting) {
            happened.push(question.input)
            write((sqlite, now) => messageRead(sqlite, turnId, question, now))
          }
        }
      } // prettier-ignore
      write((sqlite, now) => {
        endTools(sqlite)
        return completeRunMessage(sqlite, runId, now, { status, output: written.findLast((one) => !one.startsWith('step')) ?? null, reply: null })
      }) // prettier-ignore

      const chat = at.chat()
      const all = JSON.stringify(chat.map(({ parts }) => parts))
      // Once each, and in the message where it belongs.
      const last = written.findLast((one) => !one.startsWith('step'))
      for (const one of written) {
        const times = all.split(one).length - 1
        if (gone.has(one) && one !== last) expect(times, one).toBeLessThanOrEqual(1)
        else expect(times, one).toBe(1)
      }
      const place = (words: string) => chat.findIndex(({ parts }) => JSON.stringify(parts).includes(words)) // prettier-ignore
      for (const [index, question] of happened.entries())
        if (question.startsWith('question'))
          for (const [other, words] of happened.entries()) {
            if (/^(asked )?question/.test(words) || gone.has(words)) continue
            const told = `${words} and ${question}: ${happened.join(' ')}`
            // Written after it was read: below it.
            if (other > index) expect(place(words), told).toBeGreaterThan(place(question))
            else {
              // Written before that: above it. Only when the reply went on for another message while this one waited already may it stand below.
              const since = happened.slice(happened.indexOf(`asked ${question}`), other)
              const waited = since.some((one) => one.startsWith('question'))
              // Written in the same millisecond in which the reply went on, either may stand first.
              const [part, asked] = [place(words), place(question)].map((n) =>
                Date.parse(chat[n]!.createdAt),
              )
              if (Math.abs(part! - asked!) <= 1) continue
              met.waited += waited && part! > asked! ? 1 : 0
              if (!waited) expect(place(words), told).toBeLessThan(place(question))
            }
          }
      const replies = chat.filter(({ author }) => author.kind === 'agent')
      met.parted += replies.length > 1 ? 1 : 0
      met.lost += gone.size > 0 ? 1 : 0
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
    { numRuns: 120 },
  )
  // It really came to each of them.
  for (const [what, times] of Object.entries(met)) expect(times, what).toBeGreaterThan(5)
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
