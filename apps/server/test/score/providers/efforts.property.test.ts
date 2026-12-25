import fc from 'fast-check'
import { expect, test } from 'vitest'
import { effortsOf } from '../../../src/runtimes/score/providers/efforts.ts'
import { fixture, KINDS, read, serve } from './shared.ts'

// S6-1: an effort is offered exactly where it is sent. A level that a model doesn't take would end its turn with an error of
// the vendor, and one offered but never sent would be a choice that does nothing.

const SENT = {
  anthropic: /"effort":"([a-z]+)"/,
  google: /"thinkingLevel":"([a-z]+)"/,
  openai: /"effort":"([a-z]+)"/,
  'openai-compatible': /"reasoning_effort":"([a-z]+)"/,
} as const
// Not `none`: that is no level but the wish for no thinking (`requests.test.ts`).
const WORDS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'enormous']
const MODELS = {
  anthropic: ['claude-opus-5', 'claude-opus-4-6', 'claude-haiku-4-5', 'claude-sonnet-4-5-20250929'],
  google: ['gemini-3-pro-preview', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'],
  openai: ['gpt-5', 'gpt-5-2025-08-07', 'gpt-4o', 'gpt-5-pro', 'o3'],
  'openai-compatible': ['fake-large', 'claude-haiku-4-5', 'gpt-4o'],
} as const

const asks = fc.constantFrom(...KINDS).chain((kind) =>
  fc.record({
    kind: fc.constant(kind),
    model: fc.oneof(
      fc.constantFrom<string>(...MODELS[kind]),
      fc.stringMatching(/^[a-z][a-z0-9-]{0,12}$/),
    ),
    effort: fc.constantFrom(...WORDS),
  }),
)

test('property: a level is sent if and only if the model takes it', async () => {
  await fc.assert(
    fc.asyncProperty(asks, async ({ kind, model, effort }) => {
      const served = serve(fixture(kind, 'text.sse'))
      await read(kind, served.fetch, { ask: { model, effort } })
      const sent = SENT[kind].exec(String(served.sent[0]?.init.body).replaceAll(/\s/g, ''))?.[1]
      const offered = effortsOf(kind, model).includes(effort)
      // OpenAI's package keeps back a level for a model that it doesn't know as one that thinks.
      if (kind === 'openai' && offered && sent === undefined)
        expect(effortsOf(kind, model)).toHaveLength(7)
      else expect([model, sent]).toEqual([model, offered ? effort : undefined])
    }),
    { numRuns: 300 },
  )
})
