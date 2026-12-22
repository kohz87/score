export { addressProblem } from './address-problem.ts'

export interface GuardRule {
  origin: string
  /** Of the body as it is read, so after decompression. */
  maxBytes: number
  /** From the request until the first byte of the reply's body, connecting included. */
  firstByteMs: number
  /** From the request until the reply's status, when that has a shorter limit of its own. */
  answerMs?: number | undefined
  /** Between two pieces of the body. Any byte counts, an event stream's keep-alive too. */
  idleMs: number
  /** From the request until the end of the body, however busy it is. Null or left out: no such limit. See `TOTAL_MS`. */
  totalMs?: number | null
}

/**
 * `totalMs` for each kind of request. The price list is 20 MB at most and its job runs one check at a time. A model's turn has
 * its own limit (`LIMITS.turnMs`), and its loop must time the model's events itself: bytes don't show that one came.
 */
export const TOTAL_MS = { priceList: 60_000, turn: null } as const

/** `unreached`: no connection was made, so nothing was sent. `network`: anything else that broke, before the reply or in it. */
export type GuardedFetchCode =
  'other_origin' | 'redirected' | 'too_large' | 'timeout' | 'unreached' | 'network'
const SAID: Record<GuardedFetchCode, string> = {
  other_origin: 'The request was for another address than the one allowed',
  redirected: 'The address points somewhere else',
  too_large: 'The reply is too large',
  timeout: 'No answer in time',
  unreached: 'The address could not be reached',
  network: 'The connection broke',
}

/** A code only. The address and the underlying error stay out: either can hold a key. */
export class GuardedFetchError extends Error {
  override readonly name = 'GuardedFetchError'
  readonly code: GuardedFetchCode
  constructor(code: GuardedFetchCode) {
    super(SAID[code])
    this.code = code
  }
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])

/**
 * A `fetch` for one origin (RT-runtime.md 5.4). A request elsewhere is refused before anything is sent, no redirect is
 * followed, and the size and the silence of a reply are watched while it is read. An abort by the caller comes back as the
 * caller's own reason; everything else that goes wrong is a `GuardedFetchError`.
 */
export function guardedFetch(rule: GuardRule, base: typeof fetch = globalThis.fetch): typeof fetch {
  return async (input, init) => {
    if (!allowed(input instanceof Request ? input.url : String(input), rule.origin))
      throw new GuardedFetchError('other_origin')
    const given = init?.signal ?? (input instanceof Request ? input.signal : null)
    given?.throwIfAborted()

    const own = new AbortController()
    const signal = given ? AbortSignal.any([given, own.signal]) : own.signal
    // Raced against every wait, so that a stop also counts when the transport doesn't notice it.
    const stopped = new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    )
    const total =
      rule.totalMs == null
        ? undefined
        : setTimeout(() => own.abort(new GuardedFetchError('timeout')), rule.totalMs)
    const finished = () => clearTimeout(total)
    stopped.catch(finished)
    const within = async <T>(ms: number, work: Promise<T>): Promise<T> => {
      const timer = setTimeout(() => own.abort(new GuardedFetchError('timeout')), ms)
      try {
        return await Promise.race([stopped, work])
      } catch (error) {
        // The signal's reason is the caller's own or a GuardedFetchError; anything else is the transport's.
        if (signal.aborted) throw signal.reason
        finished()
        throw new GuardedFetchError(
          redirectRefused(error) ? 'redirected' : neverConnected(error) ? 'unreached' : 'network',
        )
      } finally {
        clearTimeout(timer)
      }
    }

    const began = Date.now()
    const response = await within(
      Math.min(rule.answerMs ?? rule.firstByteMs, rule.firstByteMs),
      // Awaited inside a function, so that a throw of `base` itself is judged like a rejection.
      (async () => base(input, { ...init, redirect: 'error', signal }))(),
    )
    if (response.redirected || REDIRECTS.has(response.status)) {
      own.abort(new GuardedFetchError('redirected'))
      throw new GuardedFetchError('redirected')
    }
    if (!response.body) {
      finished()
      return response
    }

    const reader = response.body.getReader()
    let patience = Math.max(1, rule.firstByteMs - (Date.now() - began))
    let size = 0
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          const { done, value } = await within(patience, reader.read())
          if (done) {
            finished()
            return controller.close()
          }
          patience = rule.idleMs
          size += value.byteLength
          if (size > rule.maxBytes) {
            const error = new GuardedFetchError('too_large')
            own.abort(error)
            throw error
          }
          controller.enqueue(value)
        },
        cancel(reason) {
          own.abort(reason)
        },
      },
      // Nothing is read ahead: a slow reader must not look like a silent provider.
      { highWaterMark: 0 },
    )
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  }
}

function allowed(address: string, origin: string): boolean {
  if (!URL.canParse(address)) return false
  const url = new URL(address)
  return /^https?:$/.test(url.protocol) && url.origin === origin && !url.username && !url.password
}

/** Node's fetch says why only in the text of the error's cause. When that changes, the code is `network`: still a refusal. */
function redirectRefused(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : null
  return cause instanceof Error && /redirect/i.test(cause.message)
}

/**
 * Only what proves that nothing was sent: the name wasn't found, or no address took the connection. The system's own error
 * names the step that failed. For several addresses there is one error each, and all of them must say so.
 */
function neverConnected(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : null
  const errors: unknown[] = cause instanceof AggregateError ? cause.errors : [cause]
  return (
    errors.length > 0 &&
    errors.every(
      (one) =>
        one instanceof Error &&
        'syscall' in one &&
        (one.syscall === 'connect' || one.syscall === 'getaddrinfo'),
    )
  )
}
