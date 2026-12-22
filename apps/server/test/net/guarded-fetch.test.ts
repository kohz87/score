import fc from 'fast-check'
import { createServer } from 'node:http'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { guardedFetch, GuardedFetchError, type GuardRule } from '../../src/net/guarded-fetch.ts'
import { loopbackFetch } from '../helpers/loopback-fetch.ts'

const RULE: GuardRule = {
  origin: 'https://api.example',
  maxBytes: 10,
  firstByteMs: 1000,
  idleMs: 300,
}
const URL_OK = 'https://api.example/v1/x'
const bytes = (length: number) => new Uint8Array(length).fill(97)
/** The code of a GuardedFetchError, or whatever else was thrown. */
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'ok',
    (error: unknown) => (error instanceof GuardedFetchError ? error.code : error),
  )
/** A body that sends each piece after its wait, and stays open when `open`. */
const paced = (pieces: [number, number][], open = false) =>
  new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const [ms, length] of pieces) {
        await new Promise((resolve) => setTimeout(resolve, ms))
        controller.enqueue(bytes(length))
      }
      if (!open) controller.close()
    },
  })

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('another origin is refused before anything is sent', async () => {
  const base = vi.fn<typeof fetch>()
  const go = guardedFetch(RULE, base)
  for (const url of [
    'https://api.example:444/v1',
    'http://api.example/v1',
    'https://api.example.evil.example/v1',
    'https://user:made-up@api.example/v1',
    'https://api.example@evil.example/v1',
    'data:text/plain,x',
    'file:///etc/hostname',
    '/v1/x',
  ])
    expect(await codeOf(go(url))).toBe('other_origin')
  expect(await codeOf(go(new Request('https://evil.example/')))).toBe('other_origin')
  expect(await codeOf(guardedFetch({ ...RULE, origin: 'null' }, base)('data:text/plain,x'))).toBe(
    'other_origin',
  )
  expect(base).not.toHaveBeenCalled()
})

test('the request goes on as it was, with redirects off whatever the caller says', async () => {
  const base = vi.fn<typeof fetch>(async () =>
    Response.json({ a: 1 }, { status: 429, headers: { 'retry-after': '7' } }),
  )
  const response = await guardedFetch(RULE, base)(new URL(URL_OK), {
    method: 'POST',
    body: 'hi',
    headers: { 'x-a': 'b' },
    redirect: 'follow',
  })
  expect(base.mock.calls[0]![1]).toMatchObject({
    method: 'POST',
    body: 'hi',
    headers: { 'x-a': 'b' },
    redirect: 'error',
  })
  expect([response.status, response.headers.get('retry-after')]).toEqual([429, '7'])
  expect(await response.json()).toEqual({ a: 1 })
})

test.each([301, 302, 303, 307, 308])(
  'a transport that hands over a %i is stopped too',
  async (status) => {
    let signal: AbortSignal | null | undefined
    const go = guardedFetch(RULE, async (_, init) => {
      signal = init?.signal
      return new Response(null, { status, headers: { location: 'https://evil.example/' } })
    })
    expect(await codeOf(go(URL_OK))).toBe('redirected')
    expect(signal?.aborted).toBe(true)
  },
)

test('exactly the allowed size passes, one byte more never does, however it is cut into pieces', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(fc.integer({ min: 1, max: 6 }), { maxLength: 5 }), async (sizes) => {
      const total = sizes.reduce((sum, size) => sum + size, 0)
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          sizes.forEach((size) => controller.enqueue(bytes(size)))
          controller.close()
        },
      })
      const response = await guardedFetch(RULE, async () => new Response(body))(URL_OK)
      let got = 0
      const code = await codeOf(
        (async () => {
          for await (const piece of response.body!) got += piece.byteLength
        })(),
      )
      expect(code).toBe(total > RULE.maxBytes ? 'too_large' : 'ok')
      expect(got).toBeLessThanOrEqual(RULE.maxBytes)
    }),
    { numRuns: 100 },
  )
})

test('silence: before the reply, before its first byte, and between two pieces; stopping aborts the request', async () => {
  let signal: AbortSignal | null | undefined
  const reply = (body: ReadableStream | null, after = 0): typeof fetch => {
    return async (_, init) => {
      signal = init?.signal
      await new Promise((resolve) => setTimeout(resolve, after))
      return new Response(body)
    }
  }
  const run = async (base: typeof fetch) => {
    const read = (async () => (await guardedFetch(RULE, base)(URL_OK)).text())()
    const code = codeOf(read)
    await vi.advanceTimersByTimeAsync(5000)
    return [await code, signal?.aborted]
  }
  expect(await run(reply(null, 1001))).toEqual(['timeout', true])
  // The headers used 600 ms of the second, so the first byte has 400 left.
  expect(await run(reply(paced([[1100, 1]]), 600))).toEqual(['timeout', true])
  expect(await run(reply(paced([[900, 1]]), 600))).toEqual(['ok', false])
  expect(await run(reply(paced([[900, 1], [299, 1], [299, 1]])))).toEqual(['ok', false]) // prettier-ignore
  expect(await run(reply(paced([[900, 1], [301, 1]])))).toEqual(['timeout', true]) // prettier-ignore
  expect(await run(reply(paced([[0, 1]], true)))).toEqual(['timeout', true])
  // The status can have a shorter limit of its own; the first byte then keeps what is left of the second.
  const quick = (base: typeof fetch) => {
    const code = codeOf(
      (async () => (await guardedFetch({ ...RULE, answerMs: 200 }, base)(URL_OK)).text())(),
    )
    return vi.advanceTimersByTimeAsync(5000).then(() => code)
  }
  expect(await quick(reply(null, 201))).toBe('timeout')
  expect(await quick(reply(paced([[790, 1]]), 199))).toBe('ok')
})

test('totalMs ends a reply that never falls silent; without it only silence does (NEW)', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.integer({ min: 1, max: 299 }), { minLength: 1, maxLength: 9 }),
      // Never right at the end of the reply: which of two timers of one moment comes first says nothing.
      fc.integer({ min: 1, max: 2700 }),
      async (waits, limit) => {
        const length = waits.reduce((sum, ms) => sum + ms, 0)
        fc.pre(limit !== length)
        const answer = async (totalMs: number | null | undefined) => {
          let signal: AbortSignal | null | undefined
          const base: typeof fetch = async (_, init) => {
            signal = init?.signal
            return new Response(paced(waits.map((ms) => [ms, 1])))
          }
          const go = guardedFetch({ ...RULE, ...(totalMs !== undefined && { totalMs }) }, base)
          const code = codeOf((async () => (await go(URL_OK)).text())())
          await vi.advanceTimersByTimeAsync(5000)
          return [await code, signal?.aborted]
        }
        expect(await answer(limit)).toEqual(length > limit ? ['timeout', true] : ['ok', false])
        expect(await answer(null)).toEqual(['ok', false])
        expect(await answer(undefined)).toEqual(['ok', false])
        // No timer is left behind.
        expect(vi.getTimerCount()).toBe(0)
      },
    ),
    { numRuns: 60 },
  )
})

test('totalMs counts from the request, and no way out leaves its timer behind (NEW)', async () => {
  const total = { ...RULE, totalMs: 500 }
  const never: typeof fetch = () => new Promise(() => {})
  const late = codeOf(guardedFetch(total, never)(URL_OK))
  await vi.advanceTimersByTimeAsync(500)
  expect(await late).toBe('timeout')

  const open: typeof fetch = async () => new Response(paced([[0, 1]], true))
  await (await guardedFetch(total, open)(URL_OK)).body!.cancel()
  await guardedFetch(total, async () => new Response(null))(URL_OK)
  await codeOf(guardedFetch(total, async () => new Response(null, { status: 302 }))(URL_OK))
  await codeOf(guardedFetch(total, () => Promise.reject(new Error('x')))(URL_OK))
  const big: typeof fetch = async () => new Response(bytes(11))
  expect(await codeOf((await guardedFetch(total, big)(URL_OK)).text())).toBe('too_large')
  const stop = new AbortController()
  const stopped = codeOf(guardedFetch(total, never)(URL_OK, { signal: stop.signal }))
  stop.abort('stop')
  expect(await stopped).toBe('stop')
  await vi.advanceTimersByTimeAsync(1)
  expect(vi.getTimerCount()).toBe(0)
})

test('a slow reader is not a silent provider', async () => {
  const two = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes(1))
      controller.enqueue(bytes(1))
      controller.close()
    },
  })
  const response = await guardedFetch(RULE, async () => new Response(two))(URL_OK)
  const reader = response.body!.getReader()
  await reader.read()
  await vi.advanceTimersByTimeAsync(60_000)
  expect((await reader.read()).done).toBe(false)
  expect((await reader.read()).done).toBe(true)
})

test("an abort ends it at once with the caller's own reason, also when the transport ignores it", async () => {
  const reason = new Error('stopped by the person')
  const never: typeof fetch = () => new Promise(() => {})
  const open: typeof fetch = async () => new Response(paced([[0, 1]], true))
  for (const base of [never, open]) {
    const stop = new AbortController()
    const read = codeOf(
      (async () => (await guardedFetch(RULE, base)(URL_OK, { signal: stop.signal })).text())(),
    )
    await vi.advanceTimersByTimeAsync(10)
    stop.abort(reason)
    expect(await read).toBe(reason)
  }
  const base = vi.fn<typeof fetch>()
  expect(
    await codeOf(guardedFetch(RULE, base)(URL_OK, { signal: AbortSignal.abort(reason) })),
  ).toBe(reason)
  expect(base).not.toHaveBeenCalled()
})

test('leaving a reply unread closes the connection', async () => {
  let signal: AbortSignal | null | undefined
  const response = await guardedFetch(RULE, async (_, init) => {
    signal = init?.signal
    return new Response(paced([[0, 1]], true))
  })(URL_OK)
  await response.body!.cancel()
  expect(signal?.aborted).toBe(true)
})

test("a transport's own error is dropped: it can hold the address or a key", async () => {
  const key = 'K' + 'e9'.repeat(12)
  const failing: (typeof fetch)[] = [
    () => {
      throw new TypeError(`bad header ${key}`)
    },
    async () => new Response(new ReadableStream({ pull: () => Promise.reject(new Error(key)) })),
  ]
  for (const base of failing) {
    const error = await (async () => (await guardedFetch(RULE, base)(URL_OK)).text())().catch(
      (thrown: unknown) => thrown,
    )
    expect(error).toBeInstanceOf(GuardedFetchError)
    expect(error).toMatchObject({ code: 'network' })
    expect((error as Error).cause).toBeUndefined()
    expect(`${(error as Error).stack}${JSON.stringify(error)}`.includes(key)).toBe(false)
  }
})

test('`unreached` only when nothing can have been sent: the name or the connection failed, at every address', async () => {
  const at = (syscall?: string) => Object.assign(new Error('x'), syscall ? { syscall } : {})
  const STEPS = [undefined, 'connect', 'getaddrinfo', 'read', 'write']
  const never = (step?: string) => step === 'connect' || step === 'getaddrinfo'
  const code = (cause: unknown) =>
    codeOf(guardedFetch(RULE, () => Promise.reject(new TypeError('x', { cause })))(URL_OK))
  for (const one of STEPS) {
    expect([one, await code(at(one))]).toEqual([one, never(one) ? 'unreached' : 'network'])
    for (const two of STEPS)
      expect([one, two, await code(new AggregateError([at(one), at(two)]))]).toEqual(
        [one, two, never(one) && never(two) ? 'unreached' : 'network'], // prettier-ignore
      )
  }
  for (const odd of [undefined, 'connect', new AggregateError([])])
    expect(await code(odd)).toBe('network')

  // The real transport: a port nobody listens on, and one that takes the request and hangs up.
  vi.useRealTimers()
  const server = createServer((request) => request.socket.destroy())
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No address')
  const origin = `http://127.0.0.1:${address.port}`
  const go = guardedFetch({ ...RULE, origin, firstByteMs: 20_000 }, loopbackFetch)
  expect(await codeOf(go(`${origin}/`))).toBe('network')
  await new Promise((resolve) => server.close(resolve))
  expect(await codeOf(go(`${origin}/`))).toBe('unreached')
})

test('a real server: a redirect is not followed and nothing reaches its target; a plain reply arrives', async () => {
  vi.useRealTimers()
  const asked: string[] = []
  const server = createServer((request, response) => {
    asked.push(request.url!)
    const status = Number(request.url!.slice(1))
    if (status === 200) response.end('hello')
    else response.writeHead(status, { location: '/target' }).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No address')
    const origin = `http://127.0.0.1:${address.port}`
    const go = guardedFetch({ ...RULE, origin, firstByteMs: 20_000 }, loopbackFetch)
    for (const status of [301, 302, 303, 307, 308])
      expect(await codeOf(go(`${origin}/${status}`))).toBe('redirected')
    expect(await (await go(`${origin}/200`)).text()).toBe('hello')
    expect(asked).toEqual(['/301', '/302', '/303', '/307', '/308', '/200'])
  } finally {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
})
