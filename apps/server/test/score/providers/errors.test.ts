import { APICallError, InvalidResponseDataError } from '@ai-sdk/provider'
import fc from 'fast-check'
import { inspect } from 'node:util'
import { expect, test } from 'vitest'
import { GuardedFetchError, type GuardedFetchCode } from '../../../src/net/guarded-fetch.ts'
import { retryAfterMs, toModelError } from '../../../src/runtimes/score/providers/errors.ts'
import {
  MODEL_ERROR_CODES,
  ModelError,
  type ModelErrorCode,
} from '../../../src/runtimes/score/types.ts'
import { fixture, KEY, KINDS, read, serve } from './shared.ts'

const failure = (cause: unknown, more: object = {}) =>
  new APICallError({ message: 'x', url: 'x', requestBodyValues: {}, cause, ...more })

test('every status has its code, and one that is not in the table is `protocol`', () => {
  const table: Record<number, ModelErrorCode> = {
    400: 'bad_request',
    401: 'auth',
    402: 'no_credit',
    403: 'auth',
    404: 'model_unavailable',
    408: 'timeout',
    413: 'bad_request',
    422: 'bad_request',
    429: 'rate_limit',
    500: 'overloaded',
    502: 'overloaded',
    503: 'overloaded',
    504: 'timeout',
    529: 'overloaded',
  }
  for (const kind of KINDS)
    for (let status = 300; status < 600; status++) {
      const made = toModelError(failure(null), kind, { status, retryAfter: null })
      expect([status, made.code, made.status]).toEqual([
        status,
        table[status] ?? 'protocol',
        status,
      ])
    }
})

test('every reason of the guarded fetch has its code, also inside an error of a package', () => {
  const table: Record<GuardedFetchCode, ModelErrorCode> = {
    other_origin: 'redirected',
    redirected: 'redirected',
    too_large: 'protocol',
    timeout: 'timeout',
    unreached: 'network',
    // Only a connection that was never made costs nothing.
    network: 'incomplete',
  }
  for (const [code, wanted] of Object.entries(table)) {
    const error = new GuardedFetchError(code as GuardedFetchCode)
    for (const thrown of [error, failure(error, { statusCode: 200 }), failure(failure(error))])
      for (const answer of [null, { status: 200, retryAfter: null }])
        expect(toModelError(thrown, 'openai', answer)).toEqual(
          new ModelError(wanted, { answered: code === 'timeout' && answer !== null }),
        )
  }
})

test('an error status counts even when the rest of that answer broke off', () => {
  const broke = failure(new GuardedFetchError('timeout'), { statusCode: 429 })
  expect(toModelError(broke, 'google', { status: 429, retryAfter: '3' })).toEqual(
    new ModelError('rate_limit', { status: 429, retryAfterMs: 3000 }),
  )
})

test('anything unknown is `protocol`; a stream without its end is `incomplete`', () => {
  const ended = new InvalidResponseDataError({ data: undefined, message: 'x' })
  expect(toModelError(ended, 'openai-compatible', null).code).toBe('incomplete')
  const loop = new Error('x')
  loop.cause = loop
  for (const thrown of [loop, null, undefined, 'x', 7, {}, [], { error: 'x' }, new TypeError('x')])
    for (const kind of KINDS) expect(toModelError(thrown, kind, null).code).toBe('protocol')
})

test('an error inside a reply is read by its number or its word, and has no status: a reply had begun', () => {
  const cases: [(typeof KINDS)[number], unknown, ModelErrorCode][] = [
    ['anthropic', { type: 'overloaded_error', message: '' }, 'overloaded'],
    [
      'anthropic',
      { type: 'invalid_request_error', message: 'prompt is too long: 9' },
      'context_full',
    ],
    ['google', { status: 'RESOURCE_EXHAUSTED', message: '' }, 'rate_limit'],
    ['anthropic', { type: 'timeout_error', message: '' }, 'timeout'],
    ['google', { code: 503, status: 'NOT_FOUND', message: '' }, 'overloaded'],
    ['openai', { code: 'context_length_exceeded', message: '' }, 'context_full'],
    [
      'openai',
      { type: 'response.failed', response: { error: { code: 'server_error' } } },
      'overloaded',
    ],
    ['openai-compatible', { code: 502, message: '' }, 'overloaded'],
    ['openai-compatible', { code: '429', message: '' }, 'rate_limit'],
    ['openai-compatible', { code: 'constructor', message: '' }, 'protocol'],
    ['openai-compatible', { message: 'context length exceeded' }, 'protocol'],
  ]
  for (const [kind, sent, code] of cases)
    expect([sent, toModelError(sent, kind, { status: 200, retryAfter: '5' })]).toEqual([
      sent,
      new ModelError(code, { answered: code === 'timeout' }),
    ])
})

test('`Retry-After` is whole seconds or an HTTP date, and nothing else', () => {
  const now = Date.parse('2026-01-01T00:00:00Z')
  expect(retryAfterMs('0', now)).toBe(0)
  expect(retryAfterMs(' 12 ', now)).toBe(12_000)
  expect(retryAfterMs('Thu, 01 Jan 2026 00:00:30 GMT', now)).toBe(30_000)
  expect(retryAfterMs('Wed, 31 Dec 2025 00:00:00 GMT', now)).toBe(0)
  for (const odd of [null, '', '-1', '1.5', 'soon', 'in 5', 'May 5', '9'.repeat(400)])
    expect([odd, retryAfterMs(odd, now)]).toEqual([odd, null])
})

const shown = (error: unknown) =>
  [
    inspect(error, { depth: null, showHidden: true }),
    JSON.stringify(error),
    String(error),
    error instanceof Error ? error.stack : '',
  ].join('\n')

test('no text of a vendor’s error leaves the adapter: not the key it repeats, not anything else (R2-3b)', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...KINDS),
      fc.constantFrom(200, 400, 401, 404, 418, 429, 500, 503),
      fc.boolean(),
      fc.string({ maxLength: 20 }),
      async (kind, status, asJson, noise) => {
        const text = `${noise} vendor-words ${KEY} ${noise}`
        const sent = {
          type: 'error',
          message: text,
          code: text,
          status: text,
          error: { type: text, code: text, status: text, message: text },
        }
        const json = JSON.stringify(sent)
        const body = status === 200 ? `data: ${json}\n\n` : asJson ? json : text
        const { events, error } = await read(
          kind,
          serve(Buffer.from(body), { status, headers: { 'retry-after': encodeURIComponent(text) } })
            .fetch,
        )
        expect(events).toEqual([])
        expect(error).toBeInstanceOf(ModelError)
        expect((error as ModelError).cause).toBeUndefined()
        expect(MODEL_ERROR_CODES).toContain((error as ModelError).code)
        expect(shown(error)).not.toContain('vendor-words')
        expect(shown(error)).not.toContain(KEY)
      },
    ),
    { numRuns: 150 },
  )
})

test('nor when it comes after text', async () => {
  for (const kind of KINDS) {
    const body = fixture(kind, 'error-after-text.sse').toString()
    const planted = body.replace(/(The model is overloaded|Overloaded)/, KEY)
    expect(planted).toContain(KEY)
    const { error } = await read(kind, serve(Buffer.from(planted)).fetch)
    expect(error).toBeInstanceOf(ModelError)
    expect(shown(error)).not.toContain(KEY)
  }
})
