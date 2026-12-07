import fc from 'fast-check'
import { expect, test } from 'vitest'
import { outputText } from '../../../src/hermes/live/routine-outputs.ts'

// Fixed bug (96f29fc2): a result was cut at the first "## Response" text, so a prompt that held that heading (or a
// failed run that repeats its prompt) was posted into the chat as if it were the answer.

const framed = (prompt: string, answer: string): string =>
  `# Cron Job: Digest\n\n**Prompt Characters:** ${Array.from(prompt).length}\n## Prompt\n\n${prompt}\n\n` +
  `**Response Characters:** ${Array.from(answer).length}\n## Response\n\n${answer}\n`

// Text with line breaks, headings, astral characters and the marker words themselves.
const piece = fc.oneof(
  fc.string({ maxLength: 12 }),
  fc.constantFrom(
    '## Response',
    '\n## Response\n',
    '**Response Characters:** 3',
    '😀',
    '\n\n',
    '## Prompt',
  ),
)
const text = fc.array(piece, { maxLength: 6 }).map((parts) => parts.join(''))
const answerText = text.filter((value) => value.trim() === value && value !== '')

test('a framed document gives back exactly its answer, whatever the prompt holds', () => {
  fc.assert(
    fc.property(text, answerText, (prompt, answer) => {
      expect(outputText(framed(prompt, answer))).toBe(answer)
    }),
    { numRuns: 120 },
  )
})

test('a framed document with an empty answer, or a wrong length, yields no answer rather than its prompt', () => {
  fc.assert(
    fc.property(text, answerText, fc.integer({ min: 1, max: 5 }), (prompt, answer, extra) => {
      expect(outputText(framed(prompt, ''))).toBeNull()
      const wrong = framed(prompt, answer).replace(
        `**Response Characters:** ${Array.from(answer).length}`,
        `**Response Characters:** ${Array.from(answer).length + extra}`,
      )
      expect(outputText(wrong)).toBeNull()
    }),
    { numRuns: 80 },
  )
})

test('a document with no response heading never yields text', () => {
  fc.assert(
    fc.property(
      fc
        .string({ maxLength: 60 })
        .filter((value) => !value.includes('## Response') && !value.includes('Prompt Characters')),
      (doc) => {
        expect(outputText(doc)).toBeNull()
      },
    ),
    { numRuns: 80 },
  )
})
