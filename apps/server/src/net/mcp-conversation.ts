import {
  LATEST_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
} from '@modelcontextprotocol/sdk/types.js'
import { Budget } from './mcp-budget.ts'
import { CAN_ASK, CLIENT, MAX_ROUNDS, type ErrorReply, type McpAsk } from './mcp-elicit.ts'
import { checkStatus, McpError } from './mcp-errors.ts'
import { mirrored, type HeaderParam } from './mcp-headers.ts'
import { isObject, type Json } from './mcp-json.ts'
import {
  PinnedError,
  pinnedRequest,
  type PinnedDeps,
  type PinnedResponse,
} from './pinned-client.ts'
import { sseData } from './sse-data.ts'

// One exchange with a connector's server: its requests, what it asks back, and the end (`mcp-client.ts` says what for).

export const MCP_MAX_BYTES = 5_000_000
const CONNECT_MS = 10_000
const END_MS = 5_000
/** A server that asks for more than this in one call isn't waiting for answers. */
const MAX_ASKED_BACK = 32

const ERROR_MAX_BYTES = 65_536

/** Where to call. All of it comes from one read of the row, so the secret and the address belong together. */
export interface McpTarget {
  /** Scheme, host and port: what the secret was given for. */
  origin: string
  path: string
  local: boolean
  /** The secret, in the header it goes into; empty without one. */
  signIn: Readonly<Record<string, string>>
}

export type Reply = { result: unknown } | ErrorReply

function fromPinned(error: PinnedError): McpError {
  switch (error.code) {
    case 'address':
    case 'other_origin':
      return new McpError('address', false)
    // The greeting failed, so nothing was sent.
    case 'tls':
      return new McpError('unreachable', false)
    case 'network':
      return new McpError('unreachable')
    case 'timeout':
      return new McpError('timeout')
    case 'too_large':
      return new McpError('unreadable')
  }
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new McpError('unreadable')
  }
}

async function readText(body: ReadableStream<Uint8Array>): Promise<string> {
  const pieces: Uint8Array[] = []
  for await (const piece of body) pieces.push(piece)
  return Buffer.concat(pieces).toString('utf8')
}

export const GREETING: Json = {
  protocolVersion: LATEST_PROTOCOL_VERSION,
  // Only a question to the person, as a form. Whether and by whom it is answered is decided at each one.
  capabilities: CAN_ASK,
  clientInfo: CLIENT,
}

/** The version a server chose in its answer to the greeting. */
export function versionIn(reply: Reply): string {
  if ('error' in reply) throw new McpError('unreadable')
  const version = isObject(reply.result) ? reply.result['protocolVersion'] : undefined
  if (typeof version !== 'string') throw new McpError('not_mcp')
  if (!SUPPORTED_PROTOCOL_VERSIONS.includes(version)) throw new McpError('unreadable')
  return version
}

/** The error in an answer that isn't 2xx; null: there is none, or it is about something else. */
function errorIn(text: string, id: number, status: number): ErrorReply | null {
  let sent: unknown
  try {
    sent = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObject(sent) || !isObject(sent['error'])) return null
  // A server that couldn't read the request names none.
  if (sent['id'] !== id && sent['id'] !== null && sent['id'] !== undefined) return null
  return { ...errorReply(sent['error']), status }
}
const errorReply = ({ message, code, data }: Json): ErrorReply => ({
  error: typeof message === 'string' ? message : '',
  ...(typeof code === 'number' ? { code } : {}),
  ...(data === undefined ? {} : { data }),
})

export class Conversation {
  readonly #target: McpTarget
  readonly #net: PinnedDeps | undefined
  readonly #own = new AbortController()
  readonly #signal: AbortSignal
  readonly budget: Budget
  readonly #ask: McpAsk | undefined
  #session: string | null = null
  #version: string | null = null
  #id = 0
  /** Protocol 2026-07-28: no greeting, no session, and each request says all of it. */
  #stateless = false
  #askedBack = 0
  #questions = 0
  #asking = false
  /** The call itself is open: only then a question can be about it. */
  #calling = false
  /** The head of its 401, when it wants to know who comes. */
  asks: Headers | null = null

  constructor(
    target: McpTarget,
    ms: number,
    signal: AbortSignal,
    net: PinnedDeps | undefined,
    ask?: McpAsk,
  ) {
    this.#target = target
    this.#net = net
    this.#ask = ask
    this.budget = new Budget(ms)
    this.#signal = AbortSignal.any([signal, this.#own.signal, this.budget.signal])
  }

  /** `left` null: the budget's own clock ends it, which stands still while a person is asked. */
  #request(
    method: 'POST' | 'DELETE',
    left: number | null,
    signal: AbortSignal,
    body?: string,
    beside: Readonly<Record<string, string>> = {},
  ) {
    const { origin, path, local, signIn } = this.#target
    const most = left ?? LONGEST_MS
    return pinnedRequest(
      {
        allow: local ? 'typed_local' : 'public',
        origin,
        maxBytes: MCP_MAX_BYTES,
        connectMs: Math.min(CONNECT_MS, left ?? this.budget.left()),
        firstByteMs: most,
        idleMs: most,
        totalMs: left,
      },
      {
        method,
        path,
        headers: {
          'user-agent': 'Score',
          ...(body === undefined
            ? {}
            : {
                accept: 'application/json, text/event-stream',
                'content-type': 'application/json',
              }),
          ...(this.#session === null ? {} : { 'mcp-session-id': this.#session }),
          ...(this.#version === null ? {} : { 'mcp-protocol-version': this.#version }),
          ...beside,
          // Last, so that nothing takes its place.
          ...signIn,
        },
        ...(body === undefined ? {} : { body }),
      },
      signal,
      this.#net,
    )
  }

  async #post(message: Json, params: readonly HeaderParam[] = []): Promise<PinnedResponse> {
    // Not sent, so nothing was done.
    if (this.budget.left() <= 0) throw new McpError('timeout', false)
    const body = JSON.stringify({ jsonrpc: '2.0', ...message })
    const beside = this.#stateless ? mirrored(body, params) : {}
    return this.#request('POST', null, this.#signal, body, beside)
  }

  async #tell(message: Json): Promise<void> {
    const { status, headers, body } = await this.#post(message)
    if (status === 401) this.asks = headers
    await body.cancel()
    checkStatus(status)
  }

  /** The answer to request `id` in what the server sent. A request of the server's own is refused, all else is passed over. */
  #answerIn(sent: unknown, id: number): Reply | null {
    for (const message of Array.isArray(sent) ? sent : [sent]) {
      if (!isObject(message)) continue
      if ('method' in message) {
        // There a server has no requests of its own, and a client sends no answers.
        if (this.#stateless) continue
        const theirs = message['id']
        if (typeof theirs !== 'string' && typeof theirs !== 'number') continue
        this.#askedBack += 1
        if (this.#askedBack > MAX_ASKED_BACK) throw new McpError('unreadable')
        if (
          message['method'] === 'elicitation/create' &&
          isObject(message['params']) &&
          this.#ask
        ) {
          this.#question(this.#ask, theirs, message['params'])
          continue
        }
        const said =
          message['method'] === 'ping'
            ? { result: {} }
            : { error: { code: -32601, message: 'Not supported' } }
        // Nobody waits for this: the answer to Score's own request is what counts.
        this.#tell({ id: theirs, ...said }).catch(() => {})
      } else if (message['id'] === id) {
        if ('result' in message) return { result: message['result'] }
        const error = message['error']
        if (isObject(error)) return errorReply(error)
      }
    }
    return null
  }

  /** The older way: it asks inside the open answer of this very call, one question at a time. */
  #question(ask: McpAsk, id: string | number, params: Json): void {
    this.#questions += 1
    // One in the answer to the greeting, or after the call, is about nothing that a person allowed.
    if (!this.#calling || this.#asking || this.#questions > MAX_ROUNDS) {
      this.#tell({ id, result: { action: 'decline' } }).catch(() => {})
      return
    }
    this.#asking = true
    this.budget
      .during(() => ask(params, this.#signal))
      .finally(() => (this.#asking = false))
      .then((result) => this.#tell({ id, result: { ...result } }))
      // Without an answer the server ends the call, or the time does.
      .catch(() => {})
  }

  /** `inHeaders`: the arguments that this server wants in headers too. */
  async ask(method: string, params: Json, inHeaders: readonly HeaderParam[] = []): Promise<Reply> {
    const id = (this.#id += 1)
    this.#calling = method === 'tools/call'
    const { status, headers, body } = await this.#post({ id, method, params }, inHeaders)
    try {
      if (status === 401) this.asks = headers
      const refusal = await this.#refusal(method, id, { status, headers, body })
      if (refusal) return refusal
      checkStatus(status)
      if (method === 'initialize') {
        const session = headers.get('mcp-session-id')
        if (session !== null && !/^[\x21-\x7e]{1,1024}$/.test(session))
          throw new McpError('unreadable')
        this.#session = session
      }
      const type = typeOf(headers)
      let answer: Reply | null = null
      if (type === 'application/json') answer = this.#answerIn(parse(await readText(body)), id)
      else if (type === 'text/event-stream')
        for await (const data of sseData(body)) {
          answer = this.#answerIn(parse(data), id)
          if (answer) break
        }
      if (!answer) throw new McpError('unreadable')
      return answer
    } finally {
      this.#calling = false
      // Ended already, or not of interest any more.
      if (!body.locked) await body.cancel().catch(() => {})
    }
  }

  /** Of a call: what the server says about an answer that isn't 2xx. A 401 is about the key, whatever stands in it. */
  async #refusal(
    method: string,
    id: number,
    { status, headers, body }: PinnedResponse,
  ): Promise<ErrorReply | null> {
    if (method !== 'tools/call' || status === 401 || status < 400) return null
    if (typeOf(headers) !== 'application/json') return null
    if (Number(headers.get('content-length') ?? 0) > ERROR_MAX_BYTES) return null
    const text = await readText(body).catch(() => null)
    return text === null || text.length > ERROR_MAX_BYTES ? null : errorIn(text, id, status)
  }

  /**
   * Every request says itself what a greeting would have said. `round`: of the call that goes on here. The same call with an
   * answer needs another number than the first time, also when a new talk goes on with it.
   */
  withoutGreeting(round: number): void {
    this.#stateless = true
    this.#id = round * 100
  }

  async greet(): Promise<void> {
    let reply: Reply
    try {
      reply = await this.ask('initialize', GREETING)
    } catch (error) {
      if (error instanceof McpError && NO_SERVER.has(error.code)) throw new McpError('not_mcp')
      throw error
    }
    this.#version = versionIn(reply)
    await this.#tell({ method: 'notifications/initialized' })
  }

  /** Closes whatever is open. The server is told that the session is over; nobody waits for it. */
  end(): void {
    this.budget.end()
    this.#own.abort()
    if (this.#session === null) return
    this.#request('DELETE', END_MS, new AbortController().signal)
      .then(({ body }) => body.cancel())
      .catch(() => {})
  }
}

const typeOf = (headers: Headers): string =>
  /^[^;\s]*/.exec(headers.get('content-type') ?? '')![0].toLowerCase()
/** What an address without an MCP server answers to a greeting. */
const NO_SERVER: ReadonlySet<string> = new Set([
  'unreadable',
  'bad_request',
  'not_found',
  'says_no',
])
/** Far beyond what a person is waited for: the budget ends a request, this only keeps a timer finite. */
const LONGEST_MS = 24 * 3_600_000

/** A `McpError`, or the caller's own reason when the caller stopped it. */
export function readable(error: unknown, signal: AbortSignal): unknown {
  if (signal.aborted) return signal.reason
  if (error instanceof PinnedError) return fromPinned(error)
  return error instanceof McpError ? error : new McpError('unreadable')
}
