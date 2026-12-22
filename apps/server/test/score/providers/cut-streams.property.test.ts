import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { ModelError } from '../../../src/runtimes/score/types.ts'
import { fixture, KINDS, read, REPLIES, result, serve } from './shared.ts'

/** The body split at these places. */
function split(body: Buffer, places: number[]): Uint8Array[] {
  const sorted = [...new Set(places.map((place) => place % body.length))].sort((a, b) => a - b)
  return [...sorted, body.length].map((end, index) => body.subarray(sorted[index - 1] ?? 0, end))
}

describe.each(KINDS)('streams of %s', (kind) => {
  const whole = new Map(
    REPLIES.map((name) => {
      const body = fixture(kind, `${name}.sse`)
      return [name, { body, result: read(kind, serve(body).fetch).then(result) }]
    }),
  )
  const get = (name: (typeof REPLIES)[number]) => {
    const found = whole.get(name)
    if (!found) throw new Error(name)
    return found
  }

  /** 13 #30: a cut reply throws, or nothing that was needed is missing and the result is that of the whole body. */
  async function checkCut(name: (typeof REPLIES)[number], length: number) {
    const { body, result: all } = get(name)
    const cut = result(await read(kind, serve(body.subarray(0, length)).fetch))
    if (cut.error === null) return expect([name, length, cut]).toEqual([name, length, await all])
    expect(cut.error).toBeInstanceOf(ModelError)
    expect([name, length, cut.finish]).toEqual([name, length, null])
    expect((await all).text.startsWith(cut.text)).toBe(true)
  }

  test('a reply cut at any event is never taken as complete', async () => {
    for (const name of REPLIES) {
      const { body } = get(name)
      for (let at = body.indexOf('\n\n'); at >= 0; at = body.indexOf('\n\n', at + 2))
        for (const length of [at, at + 1, at + 2]) await checkCut(name, length)
    }
  })

  test('nor one cut at any byte', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...REPLIES), fc.nat(100_000), (name, place) =>
        checkCut(name, place % get(name).body.length),
      ),
      { numRuns: 150 },
    )
  })

  test('how the bytes arrive changes nothing', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...REPLIES),
        fc.array(fc.nat(100_000), { maxLength: 40 }),
        async (name, places) => {
          const { body, result: all } = get(name)
          const pieces = split(body, places)
          expect(result(await read(kind, serve(pieces).fetch))).toEqual(await all)
        },
      ),
      { numRuns: 60 },
    )
  })

  test('usage is a number only when the vendor sent whole counts that fit together (R2-3a)', async () => {
    const count = fc.oneof(
      { weight: 6, arbitrary: fc.nat(500) },
      { weight: 1, arbitrary: fc.constantFrom(-1, 0.5, 1e300, null, undefined) },
    )
    const counts = fc.record({ input: count, output: count, cached: count, reasoning: count })
    let known = 0
    await fc.assert(
      fc.asyncProperty(counts, async (sent) => {
        const body = Buffer.from(withUsage(kind, get('text').body.toString(), sent))
        const { finish, text, error } = result(await read(kind, serve(body).fetch))
        // Anthropic's package refuses a reply without these two counts; that is no number either.
        if (kind === 'anthropic' && (sent.input == null || sent.output == null)) {
          expect([finish, error]).toEqual([null, new ModelError('protocol')])
          return
        }
        expect(text).toBe('Good morning ☀.')
        const usage = finish?.kind === 'finish' ? finish.usage : null
        const right = expectedUsage(kind, sent)
        if (right) known++
        expect(usage).toEqual(right)
      }),
      { numRuns: 150 },
    )
    expect(known).toBeGreaterThan(5)
  })
})

interface SentUsage {
  input: number | null | undefined
  output: number | null | undefined
  cached: number | null | undefined
  reasoning: number | null | undefined
}

/** The body of a text reply with these counts in the places where this vendor puts them. */
function withUsage(kind: (typeof KINDS)[number], body: string, sent: SentUsage): string {
  const { input, output, cached, reasoning } = sent
  const put = (event: Record<string, unknown>) => {
    if (kind === 'google')
      event.usageMetadata = {
        promptTokenCount: input,
        candidatesTokenCount: output,
        cachedContentTokenCount: cached,
        thoughtsTokenCount: reasoning,
      }
    else if (kind === 'openai-compatible' && event.usage)
      event.usage = {
        prompt_tokens: input,
        completion_tokens: output,
        prompt_tokens_details: { cached_tokens: cached },
        completion_tokens_details: { reasoning_tokens: reasoning },
      }
    else if (event.type === 'response.completed')
      Object.assign(event.response as object, {
        usage: {
          input_tokens: input,
          output_tokens: output,
          input_tokens_details: { cached_tokens: cached },
          output_tokens_details: { reasoning_tokens: reasoning },
        },
      })
    else if (event.type === 'message_start')
      Object.assign(event.message as object, {
        usage: {
          input_tokens: input,
          cache_read_input_tokens: cached,
          cache_creation_input_tokens: 0,
          output_tokens: 1,
        },
      })
    else if (event.type === 'message_delta')
      event.usage = {
        output_tokens: output,
        output_tokens_details: { thinking_tokens: reasoning },
      }
    return event
  }
  return body.replace(
    /^data: (\{.*)$/gm,
    (_, json: string) => `data: ${JSON.stringify(put(JSON.parse(json) as never))}`,
  )
}

/** Rule 4 of the brief, written a second time and without looking at the adapters. */
function expectedUsage(kind: (typeof KINDS)[number], sent: SentUsage) {
  const good = (value: unknown): value is number =>
    Number.isSafeInteger(value) && Number(value) >= 0
  const { input, output } = sent
  // A count this vendor leaves out when it has none is 0; one it always sends must be there.
  const mustHave = { cached: ['anthropic', 'openai'], reasoning: ['openai'] }
  const part = (name: 'cached' | 'reasoning') =>
    mustHave[name].includes(kind) ? sent[name] : (sent[name] ?? 0)
  const cached = part('cached')
  const reasoning = part('reasoning')
  if (!good(input) || !good(output) || !good(cached) || !good(reasoning)) return null
  const all = {
    input: kind === 'anthropic' ? input + cached : input,
    output: kind === 'google' ? output + reasoning : output,
  }
  if (all.input === 0 || all.output === 0 || cached > all.input || reasoning > all.output)
    return null
  return { ...all, cachedInput: cached, cacheWrite: 0, reasoning, reportedUsd: null }
}
