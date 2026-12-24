import {
  LATEST_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
} from '@modelcontextprotocol/sdk/types.js'
import {
  PinnedError,
  pinnedRequest,
  type PinnedDeps,
  type PinnedResponse,
} from './pinned-client.ts'
import { sseData } from './sse-data.ts'

// MCP over streamable http, the few messages Score needs (RT-runtime.md 7.5). Written by hand: the transport of the SDK opens
// a listening stream after the greeting and asks again by itself when an answer breaks off. Here one call is one greeting,
// one request and the end, nothing is sent twice, and what the server asks for is refused.

export const MCP_MAX_BYTES = 5_000_000
export const MCP_MAX_TOOLS = 256
export const MCP_LIST_MS = 15_000
export const MCP_CALL_MS = 60_000
const CONNECT_MS = 10_000
const END_MS = 5_000
const MAX_PAGES = 20
const MAX_CURSOR = 4096
/** A server that asks for more than this in one call isn't waiting for answers. */
export const MAX_ASKED_BACK = 32

export type McpErrorCode =
  | 'address'
  | 'unreachable'
  | 'timeout'
  | 'token'
  | 'denied'
  | 'sign_in'
  | 'client'
  | 'renewal'
  | 'wider'
  | 'google'
  | 'redirect'
  | 'not_mcp'
  | 'unreadable'
  | 'program'

export const MCP_SAID: Record<McpErrorCode, string> = {
  address:
    "Score doesn't open addresses inside this computer or its network. Mark the server as local if it is yours.",
  unreachable: "Score couldn't reach the server.",
  timeout: 'The server took too long to answer.',
  token: "The server didn't accept the token.",
  denied: "The server doesn't allow this with the token or sign-in it was given.",
  sign_in:
    'Sign in again: a person does that on the Connectors page. Until then this tool does nothing.',
  client:
    'The service refused the client ID or its secret. A person enters them again on the Connectors page.',
  renewal: 'The service refused to renew the sign-in. A person can look on the Connectors page.',
  wider: 'Google gave more than a person allowed, so Score didn’t use it.',
  google:
    'Google’s server refused the sign-in. The likely cause: “Use this client for an AI-powered agent” is off for the client at Google.',
  redirect: 'The server points somewhere else, so Score stopped.',
  not_mcp: "This isn't an MCP server.",
  unreadable: "The server's answer couldn't be read.",
  program: 'The program of this connector isn’t running.',
}

/** A code only, or a sentence of Score's own: no word of the server and no address. */
export class McpError extends Error {
  override readonly name = 'McpError'
  readonly code: McpErrorCode
  /** False: the server said no, or never got the request. Then a tool didn't run. */
  readonly maybeDone: boolean
  constructor(code: McpErrorCode, maybeDone = true, said = MCP_SAID[code]) {
    super(said)
    this.code = code
    this.maybeDone = maybeDone
  }
}

/** Where to call. All of it comes from one read of the row, so the secret and the address belong together. */
export interface McpTarget {
  /** Scheme, host and port: what the secret was given for. */
  origin: string
  path: string
  local: boolean
  /** The secret, in the header it goes into; empty without one. */
  signIn: Readonly<Record<string, string>>
}

export type McpAnswer =
  | { kind: 'result'; result: unknown }
  /** The server's own words, for the model only. */
  | { kind: 'refused'; message: string }
  | { kind: 'failed'; code: McpErrorCode | 'stopped'; maybeDone: boolean }

type Json = Record<string, unknown>
export type Reply = { result: unknown } | { error: string }

export const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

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

/** With these a server refuses before it does anything. After any other the work may be done: a proxy can answer 408 late. */
const REFUSES: ReadonlySet<number> = new Set([400, 401, 403, 404, 405, 413, 415, 429])

function checkStatus(status: number): void {
  if (status >= 200 && status < 300) return
  const maybeDone = !REFUSES.has(status)
  if (status >= 300 && status < 400) throw new McpError('redirect', maybeDone)
  if (status === 401) throw new McpError('token', maybeDone)
  if (status === 403) throw new McpError('denied', maybeDone)
  throw new McpError(status >= 500 ? 'unreachable' : 'unreadable', maybeDone)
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
  // None: a server may ask for nothing.
  capabilities: {},
  clientInfo: { name: 'Score', version: '1' },
}

/** The version a server chose in its answer to the greeting. */
export function versionIn(reply: Reply): string {
  if ('error' in reply) throw new McpError('unreadable')
  const version = isObject(reply.result) ? reply.result['protocolVersion'] : undefined
  if (typeof version !== 'string') throw new McpError('not_mcp')
  if (!SUPPORTED_PROTOCOL_VERSIONS.includes(version)) throw new McpError('unreadable')
  return version
}

/** All pages of a server's list of tools, unchecked, at most 256. */
export async function allTools(
  ask: (method: string, params: Json) => Promise<Reply>,
): Promise<unknown[]> {
  const tools: unknown[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const reply = await ask('tools/list', cursor === undefined ? {} : { cursor })
    const result = 'result' in reply && isObject(reply.result) ? reply.result : {}
    if (!Array.isArray(result['tools'])) throw new McpError('unreadable')
    tools.push(...result['tools'].slice(0, MCP_MAX_TOOLS - tools.length))
    const next = result['nextCursor']
    if (typeof next !== 'string' || tools.length >= MCP_MAX_TOOLS) break
    if (next.length > MAX_CURSOR) throw new McpError('unreadable')
    cursor = next
  }
  return tools
}

class Conversation {
  readonly #target: McpTarget
  readonly #net: PinnedDeps | undefined
  readonly #own = new AbortController()
  readonly #signal: AbortSignal
  readonly #until: number
  #session: string | null = null
  #version: string | null = null
  #id = 0
  #askedBack = 0
  /** The head of its 401, when it wants to know who comes. */
  asks: Headers | null = null

  constructor(target: McpTarget, ms: number, signal: AbortSignal, net: PinnedDeps | undefined) {
    this.#target = target
    this.#net = net
    this.#signal = AbortSignal.any([signal, this.#own.signal])
    this.#until = performance.now() + ms
  }

  #request(method: 'POST' | 'DELETE', left: number, signal: AbortSignal, body?: string) {
    const { origin, path, local, signIn } = this.#target
    return pinnedRequest(
      {
        allow: local ? 'typed_local' : 'public',
        origin,
        maxBytes: MCP_MAX_BYTES,
        connectMs: Math.min(CONNECT_MS, left),
        firstByteMs: left,
        idleMs: left,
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
          ...signIn,
        },
        ...(body === undefined ? {} : { body }),
      },
      signal,
      this.#net,
    )
  }

  async #post(message: Json): Promise<PinnedResponse> {
    const left = this.#until - performance.now()
    // Not sent, so nothing was done.
    if (left <= 0) throw new McpError('timeout', false)
    return this.#request('POST', left, this.#signal, JSON.stringify({ jsonrpc: '2.0', ...message }))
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
        const theirs = message['id']
        if (typeof theirs !== 'string' && typeof theirs !== 'number') continue
        this.#askedBack += 1
        if (this.#askedBack > MAX_ASKED_BACK) throw new McpError('unreadable')
        const said =
          message['method'] === 'ping'
            ? { result: {} }
            : { error: { code: -32601, message: 'Not supported' } }
        // Nobody waits for this: the answer to Score's own request is what counts.
        this.#tell({ id: theirs, ...said }).catch(() => {})
      } else if (message['id'] === id) {
        if ('result' in message) return { result: message['result'] }
        const error = message['error']
        if (isObject(error)) {
          const text = error['message']
          return { error: typeof text === 'string' ? text : '' }
        }
      }
    }
    return null
  }

  async ask(method: string, params: Json): Promise<Reply> {
    const id = (this.#id += 1)
    const { status, headers, body } = await this.#post({ id, method, params })
    try {
      if (status === 401) this.asks = headers
      checkStatus(status)
      if (method === 'initialize') {
        const session = headers.get('mcp-session-id')
        if (session !== null && !/^[\x21-\x7e]{1,1024}$/.test(session))
          throw new McpError('unreadable')
        this.#session = session
      }
      const type = /^[^;\s]*/.exec(headers.get('content-type') ?? '')![0].toLowerCase()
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
      // Ended already, or not of interest any more.
      if (!body.locked) await body.cancel().catch(() => {})
    }
  }

  async greet(): Promise<void> {
    let reply: Reply
    try {
      reply = await this.ask('initialize', GREETING)
    } catch (error) {
      if (error instanceof McpError && error.code === 'unreadable') throw new McpError('not_mcp')
      throw error
    }
    this.#version = versionIn(reply)
    await this.#tell({ method: 'notifications/initialized' })
  }

  /** Closes whatever is open. The server is told that the session is over; nobody waits for it. */
  end(): void {
    this.#own.abort()
    if (this.#session === null) return
    this.#request('DELETE', END_MS, new AbortController().signal)
      .then(({ body }) => body.cancel())
      .catch(() => {})
  }
}

/** A `McpError`, or the caller's own reason when the caller stopped it. */
function readable(error: unknown, signal: AbortSignal): unknown {
  if (signal.aborted) return signal.reason
  if (error instanceof PinnedError) return fromPinned(error)
  return error instanceof McpError ? error : new McpError('unreadable')
}

/**
 * Whether the server wants to know who comes: what its 401 says about that, or null. No token goes with it. Some greet
 * everybody and ask only when somebody wants their tools.
 */
export async function mcpChallenge(
  target: Omit<McpTarget, 'signIn'>,
  signal: AbortSignal,
  net?: PinnedDeps,
): Promise<Headers | null> {
  const server = new Conversation({ ...target, signIn: {} }, MCP_LIST_MS, signal, net)
  try {
    await server.greet()
    await server.ask('tools/list', {})
    return null
  } catch (caught) {
    if (server.asks) return server.asks
    // It answered something else. That says nothing about a sign-in.
    if (caught instanceof McpError) return null
    throw readable(caught, signal)
  } finally {
    server.end()
  }
}

/** The tools as the server lists them, unchecked, at most 256. */
export async function listMcpTools(
  target: McpTarget,
  signal: AbortSignal,
  net?: PinnedDeps,
): Promise<unknown[]> {
  const server = new Conversation(target, MCP_LIST_MS, signal, net)
  try {
    await server.greet()
    return await allTools((method, params) => server.ask(method, params))
  } catch (error) {
    throw readable(error, signal)
  } finally {
    server.end()
  }
}

/** Calls one tool once. It never fails with an error, and says whether the tool may have run. */
export async function callMcpTool(
  target: McpTarget,
  tool: { name: string; args: Json },
  signal: AbortSignal,
  net?: PinnedDeps,
): Promise<McpAnswer> {
  const server = new Conversation(target, MCP_CALL_MS, signal, net)
  let sent = false
  try {
    await server.greet()
    signal.throwIfAborted()
    sent = true
    const reply = await server.ask('tools/call', { name: tool.name, arguments: tool.args })
    return 'result' in reply
      ? { kind: 'result', result: reply.result }
      : { kind: 'refused', message: reply.error }
  } catch (caught) {
    const error = readable(caught, signal)
    if (!(error instanceof McpError)) return { kind: 'failed', code: 'stopped', maybeDone: sent }
    return { kind: 'failed', code: error.code, maybeDone: sent && error.maybeDone }
  } finally {
    server.end()
  }
}
