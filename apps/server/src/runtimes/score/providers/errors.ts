import { APICallError, EmptyResponseBodyError, InvalidResponseDataError } from '@ai-sdk/provider'
import { GuardedFetchError, type GuardedFetchCode } from '../../../net/guarded-fetch.ts'
import { ModelError, type ModelErrorCode, type ProviderKind } from '../types.ts'
import type { Answer } from './wire.ts'

// Everything a model call can fail with becomes a code here (RT-runtime.md 4.2). A vendor's text can repeat part of a key:
// it is looked at in this file and goes no further, and a `ModelError` has no place for it.

const BY_STATUS: Readonly<Record<number, ModelErrorCode>> = {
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
/** The answers that can also mean "too long". */
const MAYBE_TOO_LONG = new Set([400, 413, 422])

const BY_GUARD: Readonly<Record<GuardedFetchCode, ModelErrorCode>> = {
  other_origin: 'redirected',
  redirected: 'redirected',
  too_large: 'protocol',
  timeout: 'timeout',
  // `network` is only for a connection that was never made: it costs nothing. After that nobody can tell.
  unreached: 'network',
  network: 'incomplete',
}

/** What a status means, whoever answered with it. */
export const codeOfStatus = (status: number): ModelErrorCode => BY_STATUS[status] ?? 'protocol'

/** Why the guarded fetch gave up. `answered`: a status had come by then. */
export const fromGuard = ({ code }: GuardedFetchError, answered: boolean): ModelError =>
  new ModelError(BY_GUARD[code], { answered: code === 'timeout' && answered })

interface Words {
  /** The vendor's own code for "this conversation is too long". */
  contextFull: readonly string[]
  /** Only for a vendor that has no such code: the fixed start or part of its sentence. */
  contextPhrases: readonly RegExp[]
  /** An error inside a reply has a word where another has a status: the status that vendor would have used. */
  status: Readonly<Record<string, number>>
}

const OPENAI_STATUS = {
  server_error: 500,
  internal_error: 500,
  overloaded_error: 503,
  service_unavailable: 503,
  rate_limit_exceeded: 429,
  rate_limit_error: 429,
  insufficient_quota: 429,
  authentication_error: 401,
  invalid_api_key: 401,
  permission_error: 403,
  model_not_found: 404,
  not_found_error: 404,
  invalid_prompt: 400,
  invalid_request_error: 400,
}
// (unverified) From the packages' source and the vendors' documents as remembered; no real error was recorded yet.
const WORDS: Readonly<Record<ProviderKind, Words>> = {
  openai: {
    contextFull: ['context_length_exceeded'],
    contextPhrases: [],
    status: OPENAI_STATUS,
  },
  'openai-compatible': {
    contextFull: ['context_length_exceeded', 'exceed_context_size_error'],
    // OpenRouter and vLLM answer a bare 400 with this sentence.
    contextPhrases: [/\bmaximum context length is \d/i],
    status: OPENAI_STATUS,
  },
  anthropic: {
    contextFull: [],
    contextPhrases: [
      /^prompt is too long\b/i,
      /^input length and `max_tokens` exceed context limit\b/i,
    ],
    status: {
      api_error: 500,
      overloaded_error: 529,
      rate_limit_error: 429,
      timeout_error: 504,
      authentication_error: 401,
      permission_error: 403,
      not_found_error: 404,
      invalid_request_error: 400,
      request_too_large: 413,
    },
  },
  google: {
    contextFull: [],
    contextPhrases: [/^The input token count \(?\d+\)? exceeds the maximum number of tokens\b/i],
    status: {
      INVALID_ARGUMENT: 400,
      FAILED_PRECONDITION: 400,
      OUT_OF_RANGE: 400,
      UNAUTHENTICATED: 401,
      PERMISSION_DENIED: 403,
      NOT_FOUND: 404,
      RESOURCE_EXHAUSTED: 429,
      INTERNAL: 500,
      UNKNOWN: 500,
      UNAVAILABLE: 503,
      DEADLINE_EXCEEDED: 504,
    },
  },
}

/** Turns anything a package or the transport threw, or an `error` part, into a `ModelError`. */
export function toModelError(
  error: unknown,
  kind: ProviderKind,
  answer: Answer | null,
  now: number = Date.now(),
): ModelError {
  if (error instanceof ModelError) return error
  const said = vendorError(error)
  // An error status counts even when the rest of that answer could not be read.
  if (answer && (answer.status < 200 || answer.status > 299))
    return new ModelError(codeOf(kind, answer.status, said), {
      status: answer.status,
      retryAfterMs: retryAfterMs(answer.retryAfter, now),
    })
  for (const cause of causes(error)) {
    if (cause instanceof GuardedFetchError) return fromGuard(cause, answer !== null)
    // How the packages say "the stream ended too early"; with data it is an answer they couldn't read.
    if (EmptyResponseBodyError.isInstance(cause)) return new ModelError('incomplete')
    if (InvalidResponseDataError.isInstance(cause) && cause.data === undefined)
      return new ModelError('incomplete')
  }
  if (!said) return new ModelError('protocol')
  // The status was 200, so `status` stays null: a reply had begun, and it may cost something.
  const word = said.words.find((entry) => Object.hasOwn(WORDS[kind].status, entry))
  const status = said.status ?? (word === undefined ? null : (WORDS[kind].status[word] ?? null))
  const code = codeOf(kind, status, said)
  return new ModelError(code, { answered: code === 'timeout' && answer !== null })
}

function codeOf(kind: ProviderKind, status: number | null, said: VendorError | null) {
  if (said && (status === null || MAYBE_TOO_LONG.has(status)) && saysTooLong(kind, said))
    return 'context_full'
  return status === null ? 'protocol' : codeOfStatus(status)
}

function saysTooLong(kind: ProviderKind, said: VendorError): boolean {
  const { contextFull, contextPhrases } = WORDS[kind]
  return (
    said.words.some((word) => contextFull.includes(word)) ||
    contextPhrases.some((phrase) => phrase.test(said.message))
  )
}

interface VendorError {
  status: number | null
  words: string[]
  message: string
}

/** The error object as the vendor sent it, however it was wrapped. An `Error` of the package itself says nothing of theirs. */
function vendorError(error: unknown): VendorError | null {
  let sent: unknown = error
  if (APICallError.isInstance(error)) sent = error.data ?? parsed(error.responseBody)
  else if (error instanceof Error) return null
  else if (isRecord(error) && isRecord(error.data)) sent = error.data
  if (Array.isArray(sent)) sent = sent[0]
  if (!isRecord(sent)) return null
  if (isRecord(sent.response) && isRecord(sent.response.error)) sent = sent.response.error
  else if (isRecord(sent.error)) sent = sent.error
  if (!isRecord(sent)) return null
  const { code, type, status, message } = sent
  const number = typeof code === 'string' && /^\d{3}$/.test(code) ? Number(code) : code
  return {
    status: typeof number === 'number' ? number : null,
    words: [code, type, status].filter((word) => typeof word === 'string'),
    message: typeof message === 'string' ? message : '',
  }
}

function parsed(text: string | undefined): unknown {
  try {
    return JSON.parse(text ?? '')
  } catch {
    return null
  }
}

function* causes(error: unknown): Generator<unknown> {
  const seen = new Set<unknown>()
  let current = error
  while (current instanceof Error && !seen.has(current)) {
    seen.add(current)
    yield current
    current = current.cause
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** The one date form HTTP allows for new senders. `Date.parse` alone also takes most words that end in a number. */
const HTTP_DATE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/

/** `Retry-After` in milliseconds from now: seconds, or a date. Null when there is none or it is neither. */
export function retryAfterMs(value: string | null, now: number): number | null {
  const text = value?.trim() ?? ''
  const ms = /^\d+$/.test(text)
    ? Number(text) * 1000
    : HTTP_DATE.test(text)
      ? Math.max(0, Date.parse(text) - now)
      : NaN
  return Number.isSafeInteger(ms) ? ms : null
}
