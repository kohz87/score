import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogle } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { LanguageModelV4, LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { readdirSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { redactKeys } from '../../../src/redact-keys.ts'
import { UNREADABLE } from '../../../src/runtimes/score/providers/sdk-stream.ts'
import { ModelError, type ProviderKind } from '../../../src/runtimes/score/types.ts'
import {
  ERRORS,
  FIXTURES,
  fixture,
  KEY,
  KINDS,
  read,
  REPLIES,
  result,
  rowOf,
  serve,
} from './shared.ts'

const usage = (input: number, output: number, more: object = {}) => ({
  input,
  cachedInput: 0,
  cacheWrite: 0,
  output,
  reasoning: 0,
  reportedUsd: null,
  ...more,
})
const finish = (reason: string, used: object | null, calls: object[] = []) => ({
  kind: 'finish',
  reason,
  calls,
  usage: used,
  state: null,
})
const reply = (kind: ProviderKind, name: string) =>
  read(kind, serve(fixture(kind, `${name}.sse`)).fetch).then(result)

describe.each(KINDS)('replies of %s', (kind) => {
  const WHOLE = 'Good morning ☀.'

  test('text, thinking and usage of a good reply', async () => {
    expect(await reply(kind, 'text')).toEqual({
      text: WHOLE,
      thinking: '',
      finish: finish('stop', usage(20, 6, { cachedInput: 8 })),
      error: null,
    })
    expect(await reply(kind, 'reasoning')).toEqual({
      text: WHOLE,
      thinking: 'A greeting fits.',
      finish: finish('stop', usage(20, 15, { reasoning: 9 })),
      error: null,
    })
  })

  test('a refusal and a reply that got too long end well, with their own reason', async () => {
    expect((await reply(kind, 'refusal')).finish).toEqual(finish('refused', usage(20, 7)))
    expect((await reply(kind, 'length')).finish).toEqual(finish('length', usage(20, 2)))
  })

  test('an error after text and a part that is no JSON end the reply, and nothing after them is read', async () => {
    expect(await reply(kind, 'error-after-text')).toEqual({
      text: 'Good ',
      thinking: '',
      finish: null,
      error: new ModelError('overloaded'),
    })
    expect(await reply(kind, 'bad-json')).toEqual({
      text: 'Good ',
      thinking: '',
      finish: null,
      error: new ModelError('protocol'),
    })
  })

  test('a tool call comes with its parsed arguments; cut arguments are never repaired', async () => {
    expect((await reply(kind, 'tool-call')).finish).toEqual(
      finish('tool_calls', usage(30, 9), [
        { callId: 'call-1', name: 'read_file', args: { path: 'notes.md' } },
      ]),
    )
    const cut = await reply(kind, 'cut-arguments')
    if (kind === 'google') {
      // Its package says that the call never ended.
      expect(cut.finish).toBeNull()
      expect(cut.error).toEqual(new ModelError('protocol'))
    } else {
      expect(cut.finish).toMatchObject({
        reason: 'tool_calls',
        calls: [{ callId: 'call-1', name: 'read_file', args: UNREADABLE }],
      })
    }
  })

  test('missing usage and usage of only zeros are not known, never 0 (fixed-bugs-6 #11, #12)', async () => {
    const without = await reply(kind, 'no-usage')
    expect(without.text).toBe(WHOLE)
    // Anthropic always counts; its package refuses a reply that doesn't.
    if (kind === 'anthropic') expect(without.error).toEqual(new ModelError('protocol'))
    else expect(without.finish).toEqual(finish('stop', null))
    expect((await reply(kind, 'zero-usage')).finish).toEqual(finish('stop', null))
  })

  test('an error status gives its code, the status and when to try again', async () => {
    const codes = {
      auth: 'auth',
      'model-unavailable': 'model_unavailable',
      'rate-limit': 'rate_limit',
      overloaded: 'overloaded',
      'context-full': 'context_full',
    } as const
    for (const [name, code] of Object.entries(codes)) {
      const status = ERRORS[name as keyof typeof ERRORS]
      const { fetch } = serve(fixture(kind, `${name}.json`), {
        status,
        headers: { 'retry-after': '7' },
      })
      expect(await read(kind, fetch)).toEqual({
        events: [],
        error: new ModelError(code, { status, retryAfterMs: 7000 }),
      })
    }
  })

  test('an answer that is no stream at all is not a reply', async () => {
    for (const body of ['', '<html>Sign in</html>', '{"error":{"message":"no"}}']) {
      const { events, error } = await read(kind, serve(Buffer.from(body)).fetch)
      expect([events, error]).toEqual([[], new ModelError('incomplete')])
    }
  })
})

test('a count that is missing makes the usage unknown, also for a reply without text, where a 0 could be true', async () => {
  for (const [kind, names] of [
    ['google', ['promptTokenCount', 'candidatesTokenCount']],
    ['openai-compatible', ['prompt_tokens', 'completion_tokens', 'total_tokens']],
  ] as const) {
    const body = fixture(kind, 'tool-call.sse').toString()
    for (const name of names) {
      const without = body.replaceAll(new RegExp(`"(?:${name}|total_tokens)":\\d+,?`, 'g'), '')
      expect(without).not.toBe(body)
      const { finish: end } = result(await read(kind, serve(Buffer.from(without)).fetch))
      expect([name, end?.kind === 'finish' && end.usage]).toEqual([
        name,
        name === 'total_tokens' ? usage(30, 9) : null,
      ])
    }
  }
  // A total above the two counts says that something is in neither.
  const more = fixture('openai-compatible', 'text.sse')
    .toString()
    .replace('"total_tokens":26', '"total_tokens":40')
  const { finish: end } = result(await read('openai-compatible', serve(Buffer.from(more)).fetch))
  expect(end).toEqual(finish('stop', null))
})

// The reason for all of this: what the packages do by themselves with a stream that was cut between two events.
test('one of the four bare packages takes a cut stream as good, and Score’s adapter does not', async () => {
  const bare: Record<ProviderKind, (fetch: typeof globalThis.fetch) => LanguageModelV4> = {
    anthropic: (fetch) => createAnthropic({ ...at('anthropic'), fetch })('m'),
    google: (fetch) => createGoogle({ ...at('google'), fetch })('m'),
    openai: (fetch) => createOpenAI({ ...at('openai'), fetch }).responses('m'),
    'openai-compatible': (fetch) =>
      createOpenAICompatible({ ...at('openai-compatible'), name: 'm', fetch })('m'),
  }
  const takenAsGood: Partial<Record<ProviderKind, number>> = {}
  for (const kind of KINDS) {
    const events = fixture(kind, 'text.sse').toString().split('\n\n').slice(0, -1)
    // Without `[DONE]` a compatible reply is whole for the package too: the cuts here are before the usage.
    const last = kind === 'openai-compatible' ? events.length - 2 : events.length - 1
    let good = 0
    for (let kept = 0; kept <= last; kept++) {
      const cut = events.slice(0, kept).map((event) => `${event}\n\n`)
      if (await endsWell(bare[kind](serve(Buffer.from(cut.join(''))).fetch))) good++
      const { events: read_, error } = await read(kind, serve(Buffer.from(cut.join(''))).fetch)
      expect([kind, kept, read_.some((event) => event.kind === 'finish')]).toEqual([
        kind,
        kept,
        false,
      ])
      expect(error).toEqual(new ModelError('incomplete'))
    }
    takenAsGood[kind] = good
  }
  // When a new version changes these numbers, read what it does now; the rules above stay.
  expect(takenAsGood).toEqual({ anthropic: 0, google: 0, openai: 0, 'openai-compatible': 1 })
})

const at = (kind: ProviderKind) => ({ baseURL: rowOf(kind).baseUrl, apiKey: KEY })

async function endsWell(model: LanguageModelV4): Promise<boolean> {
  const { stream } = await model.doStream({
    prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
  })
  const parts: LanguageModelV4StreamPart[] = []
  for await (const part of stream) parts.push(part)
  const end = parts.find((part) => part.type === 'finish')
  return (
    end !== undefined &&
    !parts.some((part) => part.type === 'error') &&
    !['error', 'interrupted'].includes(end.finishReason.unified)
  )
}

test('every kind has every fixture, marked as made up, and none holds anything shaped like a key', () => {
  const expected = [
    'README.md',
    'models.json',
    'second-request.json',
    ...REPLIES.map((name) => `${name}.sse`),
    ...Object.keys(ERRORS).map((name) => `${name}.json`),
  ]
  expect(readdirSync(FIXTURES).sort()).toEqual([...KINDS])
  for (const kind of KINDS) {
    const files = readdirSync(`${FIXTURES}/${kind}`)
    expect(files.filter((name) => !name.startsWith('recorded-')).sort()).toEqual(expected.sort())
    expect(fixture(kind, 'README.md').toString()).toMatch(/Made up, not recorded/)
    for (const name of files) {
      const text = fixture(kind, name).toString()
      expect(redactKeys(text)).toBe(text)
      expect(text).not.toMatch(/\bsk-|AIza|xai-|Bearer /)
    }
  }
})
