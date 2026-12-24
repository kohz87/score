import { pinnedRequest, type PinnedDeps, type PinnedRule } from './pinned-client.ts'
import { PinnedError } from './pinned-error.ts'

// The pinned client in the shape of a `fetch`, as the base of `guardedFetch` (RT-runtime.md 5.4): the name is looked up once,
// and what is connected to is what was checked. For an address a person entered as local, unless `allow` says otherwise.

/** For the lookup, the connection and the TLS greeting. All other times are `guardedFetch`'s, which reads the answer. */
const CONNECT_MS = 15_000
const TIMED_OUTSIDE = 24 * 60 * 60_000
const WITHOUT_BODY = new Set([204, 205, 304])

export function pinnedFetch(
  {
    origin,
    maxBytes,
    allow = 'typed_local',
  }: Pick<PinnedRule, 'origin' | 'maxBytes'> & Partial<Pick<PinnedRule, 'allow'>>,
  net?: PinnedDeps,
): typeof fetch {
  const rule: PinnedRule = {
    ...{ allow, origin, maxBytes, connectMs: CONNECT_MS },
    ...{ firstByteMs: TIMED_OUTSIDE, idleMs: TIMED_OUTSIDE, totalMs: null },
  }
  return async (input, init) => {
    if (input instanceof Request) throw new TypeError('Give the address and the options apart')
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const body = init?.body ?? undefined
    if (url.origin !== origin) throw new TypeError('Another address than the one allowed')
    if (method !== 'GET' && method !== 'POST') throw new TypeError('Only GET and POST')
    if (body !== undefined && typeof body !== 'string' && !(body instanceof Uint8Array))
      throw new TypeError('Only a text or bytes can be sent')
    const signal = init?.signal ?? new AbortController().signal
    try {
      const answer = await pinnedRequest(
        rule,
        {
          ...{ method, path: url.pathname + url.search },
          headers: Object.fromEntries(new Headers(init?.headers)),
          ...(body === undefined ? {} : { body }),
        },
        signal,
        net,
      )
      const { status, headers } = answer
      if (!WITHOUT_BODY.has(status)) return new Response(answer.body, { status, headers })
      await answer.body.cancel()
      return new Response(null, { status, headers })
    } catch (error) {
      if (!(error instanceof PinnedError)) throw error
      // Said as Node's own fetch says it, which is what `guardedFetch` reads.
      if (!error.sent) Object.assign(error, { syscall: 'connect' })
      throw new TypeError('fetch failed', { cause: error })
    }
  }
}
