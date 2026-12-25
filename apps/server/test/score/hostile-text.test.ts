import { expect, test } from 'vitest'
import { MCP_MAX_BYTES } from '../../src/net/mcp-client.ts'
import { redactKeys } from '../../src/redact-keys.ts'
import { answerText } from '../../src/runtimes/score/tools/mcp-answer.ts'
import { createKnownItems } from '../../src/runtimes/score/tools/known-items.ts'
import { plain } from '../../src/runtimes/score/tools/plain.ts'
import { plainWords, readQuestion } from '../../src/runtimes/score/tools/server-question.ts'
import {
  isAnswered,
  patternOf,
  valuesOf,
} from '../../src/runtimes/score/tools/answered-question.ts'
import { toolText } from '../../src/runtimes/score/tools/tool-text.ts'

// Everything that reads the text of a server or of a mail reads it in a time that grows with its length (RT.R3-31): 6 KB of
// `[a](` once held the whole of Score for a second and more. Each text here is as long as the longest answer that is taken.

const PIECES = [
  ...[
    '[a](',
    '[',
    '![',
    '](',
    '[a](b',
    '[a](b ',
    '**',
    '** a',
    '__a',
    '`',
    '`a',
    '# ',
    '\n',
    '\n#',
    ' ',
    '\t',
  ],
  ...[
    'a',
    'A',
    '0',
    'a ',
    '"',
    '“',
    '-',
    '=',
    'a=',
    'a: ',
    'token',
    'token=',
    'key ',
    '?a',
    '&a',
    '://',
    'a://a',
    'http://a:',
  ],
  ...[
    'Bearer ',
    '-----BEGIN PRIVATE KEY-----',
    '-----END PRIVATE KEY-----',
    'sk-',
    'a@a',
    '<a@',
    '\u202e',
    '\\u{',
    'aA',
    'a_',
    '{"id":"a"},',
  ],
]
const ONE_CHOICE = {
  type: 'object',
  properties: { c: { type: 'string', enum: ['ALLOW_ONCE', 'DENY_ONCE'] } },
}
/** Generous: the machine may be busy. The fault took minutes. */
const MOST = 1500
const time = (work: () => unknown): number => {
  const from = performance.now()
  work()
  return performance.now() - from
}

test.each(PIECES)('%j again and again holds nothing up', (piece) => {
  const text = piece
    .repeat(Math.ceil(MCP_MAX_BYTES / Buffer.byteLength(piece)))
    .slice(0, MCP_MAX_BYTES)
  const id = '19b4c0de00000001'
  const items = createKnownItems()
  const run = { runId: 'r', serverId: 's' }
  const some = text.slice(0, 99_000)
  const took = {
    question: time(() =>
      readQuestion({ mode: 'form', message: text, requestedSchema: ONE_CHOICE }),
    ),
    'a shorter one': time(() =>
      readQuestion({ mode: 'form', message: some, requestedSchema: ONE_CHOICE }),
    ),
    'its words': time(() => plainWords(text)),
    'a field': time(() =>
      readQuestion({
        ...{ mode: 'form', message: 'x' },
        requestedSchema: {
          type: 'object',
          description: text,
          properties: { [some]: { type: 'string', title: text, description: text } },
        },
      }),
    ),
    names: time(() => {
      items.read(run, { structuredContent: { id, subject: text, from: text, date: text } })
      items.wordsOf(run, { threadId: id })
    }),
    'kept for good': time(() => {
      const read = readQuestion({
        ...{ mode: 'form', message: some.slice(0, 1100), requestedSchema: ONE_CHOICE },
      })
      if (!read.ok) return
      const of = (name: string) => some.slice(0, name.length * 20)
      const values = valuesOf({
        names: [{ what: of('what'), who: of('who'), when: of('when') }],
        args: Array.from({ length: 50 }, (_, at) => ({ name: `a${at}`, value: some.slice(at) })),
      })
      isAnswered(read.question, patternOf(read.question, values) ?? [], values)
    }),
    'the answer': time(() => {
      const { text: said } = answerText({ content: [{ type: 'text', text }] })!
      toolText(Buffer.from(plain(said)), redactKeys)
    }),
  }
  for (const [what, ms] of Object.entries(took)) expect(ms, what).toBeLessThan(MOST)
})

test('a text that was cut is never taken for whole, and no half of a key is left at its end', () => {
  const key = `sk-${'aB3dE5gH7jK9mN1p'.repeat(3)}`
  for (let before = 5940; before < 6010; before += 5) {
    const words = plainWords(`${'word '.repeat(before / 5)}${key} and more`)
    expect(words).not.toContain('aB3dE5')
  }
  const read = readQuestion({
    mode: 'form',
    message: 'word '.repeat(3000),
    requestedSchema: ONE_CHOICE,
  })
  expect(read).toMatchObject({ ok: true, question: { cut: true } })
})
