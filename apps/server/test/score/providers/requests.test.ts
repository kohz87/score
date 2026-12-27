import { inspect } from 'node:util'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { pictureRules } from '../../../src/runtimes/score/picture-rules.ts'
import { createProvider } from '../../../src/runtimes/score/providers/create.ts'
import { IMAGE_NOT_SHOWN } from '../../../src/runtimes/score/providers/sdk-request.ts'
import { LIMITS, ModelError, TurnError } from '../../../src/runtimes/score/types.ts'
import { ask, fixture, KEY, keysWith, KINDS, read, rowOf, serve } from './shared.ts'

afterEach(() => vi.unstubAllEnvs())

const REQUEST = {
  anthropic: { path: '/messages', header: 'x-api-key', value: KEY, limit: ['max_tokens'] },
  google: {
    path: '/models/made-up-model:streamGenerateContent?alt=sse',
    header: 'x-goog-api-key',
    value: KEY,
    limit: ['generationConfig', 'maxOutputTokens'],
  },
  openai: {
    path: '/responses',
    header: 'authorization',
    value: `Bearer ${KEY}`,
    limit: ['max_output_tokens'],
  },
  'openai-compatible': {
    path: '/chat/completions',
    header: 'authorization',
    value: `Bearer ${KEY}`,
    limit: ['max_tokens'],
  },
} as const
const EFFORT = {
  anthropic: ['output_config', 'effort'],
  google: ['generationConfig', 'thinkingConfig', 'thinkingLevel'],
  openai: ['reasoning', 'effort'],
  'openai-compatible': ['reasoning_effort'],
} as const
const at = (value: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>(
    (inner, name) => (inner as Record<string, unknown> | undefined)?.[name],
    value,
  )

describe.each(KINDS)('requests of %s', (kind) => {
  const whole = () => serve(fixture(kind, 'text.sse'))
  const bodyOf = (served: ReturnType<typeof serve>) =>
    JSON.parse(String(served.sent[0]?.init.body)) as Record<string, unknown>

  test('one request to the provider’s own address, no redirect, the key in one header only', async () => {
    const served = whole()
    expect((await read(kind, served.fetch)).error).toBeNull()
    const { path, header, value, limit } = REQUEST[kind]
    expect(served.sent.map(({ url }) => url)).toEqual([`${rowOf(kind).baseUrl}${path}`])
    const { init } = served.sent[0]!
    expect([init.method, init.redirect]).toEqual(['POST', 'error'])
    const holding = [...new Headers(init.headers)].filter(([, text]) => text.includes(KEY))
    expect(holding).toEqual([[header, value]])
    expect(String(init.body)).not.toContain(KEY)
    expect(at(bodyOf(served), limit)).toBe(8192)
  })

  test('the system text is no user message, and an image is a line of text', async () => {
    const served = whole()
    await read(kind, served.fetch, {
      ask: {
        system: 'SYSTEM-TEXT',
        messages: [
          { role: 'user', parts: [{ kind: 'image', mediaId: 'media-1' }] },
          { role: 'assistant', parts: [{ kind: 'text', text: 'Yes?' }] },
          { role: 'user', parts: [{ kind: 'text', text: 'Go on.' }] },
        ],
      },
    })
    const body = bodyOf(served)
    const messages = (body.messages ?? body.input ?? body.contents) as { role: string }[]
    expect(JSON.stringify(body)).toContain('SYSTEM-TEXT')
    const fromUser = JSON.stringify(messages.filter(({ role }) => role === 'user'))
    expect(fromUser).not.toContain('SYSTEM-TEXT')
    expect(fromUser).toContain(IMAGE_NOT_SHOWN)
    expect(JSON.stringify(body)).not.toContain('media-1')
  })

  test('a picture goes with its type, in the words of the vendor, in every type that Score sends it', async () => {
    const bytes = Uint8Array.of(137, 80, 78, 71)
    for (const contentType of pictureRules(kind).types) {
      const served = whole()
      const parts = [
        { kind: 'text' as const, text: 'What is this?' },
        { kind: 'image' as const, mediaId: 'media-1' },
      ]
      const readPicture = () => ({ bytes, contentType })
      const ask = { messages: [{ role: 'user' as const, parts }] }
      expect((await read(kind, served.fetch, { ask, readPicture })).error).toBeNull()
      const body = JSON.stringify(bodyOf(served))
      expect(body).toContain(Buffer.from(bytes).toString('base64'))
      expect(body).toContain(contentType)
      expect(body).not.toContain('media-1')
    }
  })

  test('a known effort is sent, an unknown one is not', async () => {
    for (const [effort, sent] of [
      ['high', 'high'],
      ['enormous', undefined],
      [null, undefined],
    ] as const) {
      const served = whole()
      await read(kind, served.fetch, {
        ask: { effort, ...(kind === 'openai' && { model: 'gpt-5' }) },
      })
      expect([effort, at(bodyOf(served), EFFORT[kind])]).toEqual([effort, sent])
    }
  })

  test('calls and results that do not fit together are refused before anything is sent, not left out', async () => {
    const call = (callId: string) => ({
      role: 'assistant' as const,
      parts: [{ kind: 'tool_call' as const, callId, name: 'read_file', args: {} }],
    })
    const results = (...ids: string[]) => ({
      role: 'tool' as const,
      parts: ids.map((callId) => ({ kind: 'tool_result' as const, callId, ok: true, text: '' })),
    })
    for (const messages of [
      [results('c')],
      [call('c')],
      [call('c'), call('d'), results('d')],
      [call('c'), results('d')],
      [call('c'), results('c', 'c')],
      [call('c'), results()],
      [call('c'), results('c'), results('c')],
    ]) {
      const change = { messages }
      const served = whole()
      expect((await read(kind, served.fetch, { ask: change })).error).toEqual(
        new ModelError('bad_request'),
      )
      expect(served.sent).toEqual([])
    }
  })

  test('no key: nothing is sent, and no key or address of the environment is used', async () => {
    for (const name of ['OPENAI', 'ANTHROPIC', 'GOOGLE_GENERATIVE_AI', 'GEMINI', 'GOOGLE']) {
      vi.stubEnv(`${name}_API_KEY`, 'made-up-environment-key')
      vi.stubEnv(`${name}_BASE_URL`, 'https://elsewhere.invalid/v1')
    }
    const served = whole()
    expect(() =>
      createProvider(rowOf(kind), { keys: keysWith(null), fetch: served.fetch }),
    ).toThrow(new TurnError('no_key'))
    expect(served.sent).toEqual([])

    const local = { local: true, baseUrl: 'http://127.0.0.1:9/v1', origin: 'http://127.0.0.1:9' }
    expect((await read(kind, served.fetch, { key: null, row: local })).error).toBeNull()
    const { init, url } = served.sent[0]!
    expect(url.startsWith('http://127.0.0.1:9/v1/')).toBe(true)
    const { header, value } = REQUEST[kind]
    expect(new Headers(init.headers).get(header)).toBe(value.replace(KEY, 'local'))
    expect(inspect([...new Headers(init.headers)])).not.toContain('environment-key')
  })

  test('the provider shows its key nowhere', () => {
    const provider = createProvider(rowOf(kind), { keys: keysWith(KEY), fetch: whole().fetch })
    expect(inspect(provider, { depth: null, showHidden: true })).not.toContain(KEY)
    expect(JSON.stringify(provider)).not.toContain(KEY)
  })

  test('another address than the row’s, a redirect and a dead line have their codes, without a second try', async () => {
    const elsewhere = whole()
    const moved = await read(kind, elsewhere.fetch, { row: { origin: 'https://other.invalid' } })
    expect([moved.error, elsewhere.sent]).toEqual([new ModelError('redirected'), []])
    const redirect = serve([], { status: 307, headers: { location: 'https://other.invalid' } })
    expect((await read(kind, redirect.fetch)).error).toEqual(new ModelError('redirected'))
    let tries = 0
    const dead: typeof fetch = () => {
      tries++
      const cause = Object.assign(new Error(KEY), { syscall: 'connect' })
      return Promise.reject(new TypeError('fetch failed', { cause }))
    }
    expect((await read(kind, dead)).error).toEqual(new ModelError('network'))
    expect(tries).toBe(1)
  })

  test('a line that breaks once something was sent isn’t `network`: the call may have cost something', async () => {
    const reset = () =>
      new TypeError('fetch failed', {
        cause: Object.assign(new Error(KEY), { code: 'ECONNRESET', syscall: 'read' }),
      })
    const beforeTheAnswer: typeof fetch = () => Promise.reject(reset())
    const pieces = [': the model is at work\n\n', ': the model is at work\n\n']
    const afterIt: typeof fetch = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            const piece = pieces.shift()
            if (piece) controller.enqueue(new TextEncoder().encode(piece))
            else controller.error(reset())
          },
        }),
      )
    for (const fetch of [beforeTheAnswer, afterIt])
      expect(await read(kind, fetch)).toEqual({ events: [], error: new ModelError('incomplete') })
    expect(pieces).toEqual([])
  })

  test('120 s for the answer, 270 s for the first byte of the reply', async () => {
    vi.useFakeTimers()
    try {
      const { answerMs, firstEventMs } = LIMITS
      const silent: typeof fetch = async () => new Response(new ReadableStream({}))
      for (const [fetch, limit, answered] of [
        [() => new Promise<never>(() => {}), answerMs, false],
        [silent, firstEventMs, true],
      ] as const) {
        let over = false
        const reply = read(kind, fetch).finally(() => (over = true))
        await vi.advanceTimersByTimeAsync(limit - 1)
        expect(over).toBe(false)
        await vi.advanceTimersByTimeAsync(1)
        expect((await reply).error).toEqual(new ModelError('timeout', { answered }))
      }
    } finally {
      vi.useRealTimers()
    }
  })

  test('a stop ends the reply with its own reason: before, while waiting and in the middle', async () => {
    const reason = { stopped: 'by the person' }
    const early = whole()
    const before = await read(kind, early.fetch, { ask: { signal: AbortSignal.abort(reason) } })
    expect([before, early.sent]).toEqual([{ events: [], error: reason }, []])

    const waiting = new AbortController()
    const never: typeof fetch = () => {
      queueMicrotask(() => waiting.abort(reason))
      return new Promise(() => {})
    }
    const stopped = await read(kind, never, { ask: { signal: waiting.signal } })
    expect(stopped).toEqual({ events: [], error: reason })

    const middle = new AbortController()
    const { fetch, request } = openAfter(fixture(kind, 'length.sse'), 'Good ')
    const provider = createProvider(rowOf(kind), { keys: keysWith(KEY), fetch })
    const reply = async () => {
      for await (const event of provider.stream(ask({ signal: middle.signal }))) {
        expect(event).toEqual({ kind: 'text', text: 'Good ' })
        setTimeout(() => middle.abort(reason), 5)
      }
    }
    await expect(reply()).rejects.toBe(reason)
    expect(request().aborted).toBe(true)
  })

  test('leaving a reply early ends its request', async () => {
    const { fetch, request } = openAfter(fixture(kind, 'length.sse'), 'Good ')
    const provider = createProvider(rowOf(kind), { keys: keysWith(KEY), fetch })
    for await (const event of provider.stream(ask())) if (event.kind === 'text') break
    await vi.waitFor(() => expect(request().aborted).toBe(true))
  })
})

/** A server that sends the event with this text and then nothing more, with the line left open. */
function openAfter(body: Buffer, text: string) {
  const end = body.indexOf('\n\n', body.indexOf(text)) + 2
  let signal: AbortSignal | null | undefined
  const fetch: typeof globalThis.fetch = async (_, init) => {
    signal = init?.signal
    return new Response(
      new ReadableStream({
        start: (controller) => controller.enqueue(new Uint8Array(body.subarray(0, end))),
      }),
    )
  }
  return {
    fetch,
    request: () => {
      if (!signal) throw new Error('Nothing was sent')
      return signal
    },
  }
}

test('OpenAI’s package leaves the effort out for a model it doesn’t know as a reasoning one', async () => {
  const served = serve(fixture('openai', 'text.sse'))
  await read('openai', served.fetch, { ask: { effort: 'high' } })
  expect(String(served.sent[0]?.init.body)).not.toContain('effort')
})

test('thinking is asked for where it is sent only on request, and only of models that think', async () => {
  const sent = async (kind: 'openai' | 'google', model: string, effort: string | null) => {
    const served = serve(fixture(kind, 'text.sse'))
    await read(kind, served.fetch, { ask: { model, effort } })
    const body = JSON.parse(String(served.sent[0]?.init.body)) as Record<string, unknown>
    return kind === 'openai'
      ? at(body, ['reasoning', 'summary'])
      : at(body, ['generationConfig', 'thinkingConfig', 'includeThoughts'])
  }
  for (const effort of [null, 'high']) {
    expect(await sent('openai', 'gpt-5', effort)).toBe('auto')
    expect(await sent('openai', 'gpt-4o', effort)).toBeUndefined()
    for (const model of ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-3-pro-preview'])
      expect([model, await sent('google', model, effort)]).toEqual([model, true])
    for (const model of ['gemini-2.0-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-flash-image'])
      expect([model, await sent('google', model, effort)]).toEqual([model, undefined])
  }
  expect(await sent('openai', 'gpt-5', 'none')).toBeUndefined()
})

test('Google’s package may not send a second, paid request to go on with a long reply (R2-3d)', async () => {
  const part = { content: { role: 'model', parts: [{ text: 'Good ' }] }, index: 0 }
  const long = {
    candidates: [{ ...part, finishReason: 'CONTINUATION', continuationToken: 'more' }],
  }
  const end = { candidates: [{ ...part, finishReason: 'STOP' }] }
  let requests = 0
  const { events, error } = await read('google', (...sent) =>
    serve(Buffer.from(`data: ${JSON.stringify(requests++ === 0 ? long : end)}\n\n`)).fetch(...sent),
  )
  expect(events).toEqual([{ kind: 'text', text: 'Good ' }])
  expect(error).toEqual(new ModelError('incomplete'))
  expect(requests).toBe(1)
})

test('a compatible reply ends at `[DONE]`, also when the server keeps the line open or sends more', async () => {
  const body = fixture('openai-compatible', 'text.sse')
  const open = openAfter(body, '[DONE]')
  expect((await read('openai-compatible', open.fetch)).events.at(-1)?.kind).toBe('finish')
  const more = Buffer.concat([body, Buffer.from('data: {"error":{"message":"late"}}\n\n')])
  expect((await read('openai-compatible', serve(more).fetch)).error).toBeNull()
  // As text of the model it ends nothing.
  const said = body.toString().replace('Good ', 'data: [DONE]\\n\\ndata: [DONE] ')
  const { events, error } = await read('openai-compatible', serve(Buffer.from(said)).fetch)
  expect([events[0], error]).toEqual([
    { kind: 'text', text: 'data: [DONE]\n\ndata: [DONE] ' },
    null,
  ])
})

test('a reason to end that nobody knows is not a finished reply', async () => {
  const body = fixture('openai-compatible', 'text.sse').toString()
  for (const [word, code] of [
    ['error', 'incomplete'],
    ['something_new', 'protocol'],
  ] as const) {
    const odd = body.replace('"finish_reason":"stop"', `"finish_reason":"${word}"`)
    const { events, error } = await read('openai-compatible', serve(Buffer.from(odd)).fetch)
    expect(events.some((event) => event.kind === 'finish')).toBe(false)
    expect(error).toEqual(new ModelError(code))
  }
})
