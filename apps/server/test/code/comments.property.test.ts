import fc from 'fast-check'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { expect, test } from 'vitest'
import { codeSpan, commentWords } from '../../src/code/agent-words.ts'
import { anchorAt, linesOf, placeOf } from '../../src/code/comment-place.ts'
import { findingsIn } from '../../src/code/findings.ts'
import { shortAnswer } from '../../src/code/replies.ts'
import { commentPlace } from './comment-helpers.ts'
import { AGENT, code } from './helpers.ts'

// Few different lines, so that the same one stands in a file more than once.
const line = fc.constantFrom('', '}', '  }', 'read()', 'x = 1', 'éé 😀')
const file = fc.array(line, { minLength: 1, maxLength: 12 })
type Edit = { at: number; cut: number; put: string[] }
const edits = fc.array(
  fc.record({ at: fc.nat(12), cut: fc.nat(3), put: fc.array(line, { maxLength: 3 }) }),
  { maxLength: 5 },
)
const edited = (lines: string[], all: Edit[]) =>
  all.reduce((now, { at, cut, put }) => now.toSpliced(Math.min(at, now.length), cut, ...put), lines)

test('U4-6b: after any edits a comment is on the same text, says when that is another line, or says it is gone', () => {
  fc.assert(
    fc.property(file, fc.nat(11), edits, (lines, pick, all) => {
      const n = (pick % lines.length) + 1
      const anchor = anchorAt(lines, n)!
      const now = edited(lines, all)
      const { place, line: found } = placeOf(anchor, now)
      if (place === 'gone') {
        expect(now).not.toContain(anchor.lineText)
        expect(found).toBe(n)
      } else {
        expect(now[found - 1]).toBe(anchor.lineText)
        expect(place).toBe(found === n ? 'here' : 'moved')
      }
    }),
    { numRuns: 500 },
  )
})

test('U4-6b: lines written above don’t take a comment to an equal line, for the lines around it are known', () => {
  const lines = ['a {', '  one', '}', 'b {', '  two', '}', 'c {', '  three', '}']
  fc.assert(
    fc.property(
      fc.nat(8),
      fc.array(fc.constantFrom('new', ''), { maxLength: 9 }),
      (pick, above) => {
        const anchor = anchorAt(lines, pick + 1)!
        const at = placeOf(anchor, [...above, ...lines])
        expect(at.line).toBe(pick + 1 + above.length)
      },
    ),
    { numRuns: 200 },
  )
  expect(placeOf(anchorAt(lines, 3)!, null)).toEqual({ place: 'gone', line: 3 })
  expect(anchorAt(lines, 10)).toBeNull()
  expect(linesOf('a\r\nb\rc\n')).toEqual(['a', 'b', 'c', ''])
})

const rough = fc.string({
  unit: fc.constantFrom('`', '```', '~~~', '\n', ' ', '#', '>', 'a', '\t', '\u202e', '\u0007'),
  maxLength: 30,
})

test('the text of a line and a path are quotes that can’t end themselves, whatever stands in them', () => {
  fc.assert(
    fc.property(rough, rough, rough, (path, lineText, text) => {
      const at = { place: 'here', line: 5 } as const
      const words = commentWords({
        ...{ path, at, folder: path, text },
        lineText: lineText.replaceAll('\n', ' '),
      })
      const [intro, quote] = fromMarkdown(words).children
      expect(intro!.type).toBe('paragraph')
      // One line, whatever the path holds.
      expect(intro!.position!.end.line).toBe(1)
      expect(quote!.type).toBe('code')
      // The quote is over on its fifth line; what the person wrote begins after it, as it is.
      expect(quote!.position!.end.line).toBe(5)
      expect(words.endsWith(`\n\n${text}`)).toBe(true)
      expect(words.slice(0, words.length - text.length)).not.toMatch(/\u202e|(?![\n\t])\p{Cc}/u)
    }),
    { numRuns: 300 },
  )
  expect(codeSpan('a`b')).toBe('`` a`b ``')
})

test('findings: what was written as one is found, and other text is none', () => {
  const name = fc.stringMatching(/^[a-z]{1,8}(?:\/[a-z]{1,8}){0,2}\.ts$/)
  fc.assert(
    fc.property(
      name,
      fc.integer({ min: 1, max: 99_999 }),
      fc.stringMatching(/^[a-z][a-z :`]{0,20}[a-z]$/),
      fc.constantFrom('', '- ', '* ', '12. '),
      fc.constantFrom('', '`', '**'),
      (path, at, text, mark, quote) => {
        const answer = `I looked.\n${mark}${quote}${path}:${at}${quote}: ${text}\nThat is all.`
        expect(findingsIn(answer)).toEqual([{ path, line: at, text }])
      },
    ),
    { numRuns: 200 },
  )
  const none = ['Note: 5: x', 'a.ts: x', 'a.ts:0: x', 'a.ts:5:', 'https://a.example:80/x: y', '']
  expect(findingsIn(none.join('\n'))).toEqual([])
  expect(findingsIn(Array.from({ length: 300 }, (_, n) => `a:${n + 1}: x`).join('\n'))).toHaveLength(100) // prettier-ignore
})

test('a cut answer is at most 2,000 characters and never ends in half a letter', () => {
  fc.assert(
    fc.property(fc.integer({ min: 1990, max: 2005 }), (before) => {
      const text = shortAnswer(`${'a'.repeat(before)}😀😀😀`)
      expect(text.length).toBeLessThanOrEqual(2000)
      expect(text.isWellFormed()).toBe(true)
      expect(text).not.toContain('\uFFFD')
    }),
    { numRuns: 30 },
  )
})

type Step = 'click' | 'double' | 'resend' | 'restart' | 'start' | 'finish' | 'fail' | 'off'
const steps = fc.array(
  fc.constantFrom<Step>('click', 'double', 'resend', 'restart', 'start', 'finish', 'fail', 'off'),
  { minLength: 1, maxLength: 12 },
)

test('U4-6a: lost answers, double clicks and restarts: one comment is one message, and gets at most one answer', async () => {
  const h = commentPlace()
  h.file('a.ts', 'one\ntwo\n')
  let round = 0
  await fc.assert(
    fc.asyncProperty(steps, async (all) => {
      round += 1
      const add = { path: 'a.ts', line: 2, lineText: 'two', text: 'Why?', sendTo: null }
      const headers = { 'idempotency-key': `add-${round}` }
      // The browser never got the first answer, and asks again with the same key.
      const first = await h.send('POST', `${code(AGENT)}/comments`, add, headers)
      const second = await h.send('POST', `${code(AGENT)}/comments`, add, headers)
      expect(second.json()).toEqual(first.json())
      const { id } = first.json<{ id: string }>()
      const messageId = `code-comment:${id}`
      const turns = () => h.turns().filter((turn) => turn.parent_message_id === messageId)
      const send = (key?: string) =>
        h.send(
          ...(['PATCH', `${code(AGENT)}/comments/${id}`, { sendTo: 'builder' }] as const),
          key === undefined ? {} : { 'idempotency-key': key },
        )
      let going: Awaited<ReturnType<typeof h.start>> | undefined
      let answered = false
      for (const step of all) {
        if (step === 'click') await send()
        if (step === 'double') await Promise.all([send(), send(), send()])
        if (step === 'resend') await send('same')
        if (step === 'restart') await h.restart()
        if (step === 'off') await h.stop()
        if (step === 'start' && turns().some(({ state }) => state === 'pending'))
          going = await h.start('builder', messageId)
        if ((step === 'finish' || step === 'fail') && going) {
          await h.finish(going, 'Because.', step === 'fail' ? 'failed' : 'completed')
          answered = step === 'finish'
          going = undefined
        }
      }
      await h.restart()
      await h.settle()
      const asked = all.some((step) => ['click', 'double', 'resend'].includes(step)) ? 1 : 0
      expect(h.messages().filter((one) => one.id === messageId)).toHaveLength(asked)
      expect(turns()).toHaveLength(asked)
      const shown = (await h.comments(AGENT)).filter((one) => [one.id, one.answerTo].includes(id))
      expect(shown.map(({ answerTo }) => answerTo)).toEqual(answered ? [null, id] : [null])
      expect(h.at.errors).toEqual([])
    }),
    { numRuns: 25 },
  )
}, 60_000)
