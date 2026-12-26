import {
  answered,
  inputWanted,
  isKnownResult,
  knowsNoStateless,
  MAX_ROUNDS,
  STATELESS_META,
  wantsForm,
  type ErrorReply,
  type McpAsk,
  type Pending,
} from './mcp-elicit.ts'
import { Conversation, readable, type McpTarget, type Reply } from './mcp-conversation.ts'
import { McpError, REFUSES, type McpErrorCode } from './mcp-errors.ts'
import { headerParams, isHeaderMismatch } from './mcp-headers.ts'
import { isObject, type Json } from './mcp-json.ts'
import type { PinnedDeps } from './pinned-client.ts'

// MCP over streamable http, the few messages Score needs (RT-runtime.md 7.5). Written by hand: the transport of the SDK opens
// a listening stream after the greeting and asks again by itself when an answer breaks off. Here one call is one greeting,
// one request and the end, and nothing that may have been done is sent twice. What the server asks for is refused, but for one
// thing: a call may ask the person something (`mcp-elicit.ts`). A server of the newer protocol gets no greeting, only the call.

export { GREETING, MCP_MAX_BYTES, versionIn } from './mcp-conversation.ts'
export type { McpTarget, Reply } from './mcp-conversation.ts'
export * from './mcp-errors.ts'
export { isObject } from './mcp-json.ts'

export const MCP_MAX_TOOLS = 256
export const MCP_LIST_MS = 15_000
export const MCP_CALL_MS = 60_000
const MAX_PAGES = 20
const MAX_CURSOR = 4096

export type McpAnswer =
  | { kind: 'result'; result: unknown }
  /** The server's own words, for the model only. */
  | { kind: 'refused'; message: string }
  /** `said`: the server's own words, where it isn't known what they are worth. `pending`: the server waits for the answer it didn't get; the same call may go on from there with another key. */
  | {
      kind: 'failed'
      code: McpErrorCode | 'stopped'
      maybeDone: boolean
      pending?: Pending
      said?: string
    }

/** How a call may ask the person, and how its server wants to be spoken to. */
export interface Asking {
  ask: McpAsk
  /** The server said earlier that it wants the newer way. */
  stateless: boolean
  /** It says so now, or that it doesn't know that way. Told before anything else is sent. */
  learned(this: void, stateless: boolean): void
  /**
   * The server refused the headers of the call, which are made from the tool's schema, and here is what it lists now,
   * unchecked. Answers with the schema of now, or null when the tool isn't the one that was allowed any more.
   */
  listed?(this: void, tools: unknown[]): unknown
  /** Goes on where a call stopped because its key was over. */
  from?: Pending | undefined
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

const listStateless = (server: Conversation): Promise<unknown[]> =>
  allTools((method, params) => server.ask(method, { ...params, _meta: STATELESS_META }))

/** After these a greeting may still help. It changes nothing about a key, a limit or a server that is slow. */
const TRY_GREETING: ReadonlySet<string> = new Set([
  ...['bad_request', 'not_found', 'says_no', 'unreadable', 'denied', 'unreachable'],
])

/**
 * The same of a server that said that it wants to be called without a greeting. It is asked for its tools in the same way, as
 * it may say there only what it wants in headers. When it refuses that, it is greeted. `unsure`: it did not say that it
 * doesn't know that way, so what it listed after a greeting may be another list than its own.
 */
export async function listWithoutGreeting(
  target: McpTarget,
  signal: AbortSignal,
  net?: PinnedDeps,
): Promise<{ tools: unknown[]; unsure: boolean }> {
  const newer = new Conversation(target, MCP_LIST_MS, signal, net)
  newer.withoutGreeting(0)
  let first: McpError
  try {
    return { tools: await listStateless(newer), unsure: false }
  } catch (caught) {
    const error = readable(caught, signal)
    if (!(error instanceof McpError && TRY_GREETING.has(error.code))) throw error
    first = error
  } finally {
    newer.end()
  }
  try {
    const tools = await listMcpTools(target, signal, net)
    // Only a 400 says it. A 404 is what an old server answers, and also what a new one does while it is being changed.
    return { tools, unsure: first.code !== 'bad_request' }
  } catch (error) {
    // That it takes no greeting is no news.
    throw error instanceof McpError && error.code === 'not_mcp' ? first : error
  }
}

/** The tools as the server lists them after a greeting, unchecked, at most 256. */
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

/** `schema`: of its arguments, as the server listed it. Some of them may have to stand in headers. */
type Call = { name: string; args: Json; schema?: unknown }

/** A refusal of 5xx may hide work that was done; any other is an answer to the call. */
const refused = ({ error, status = 200 }: ErrorReply): McpAnswer =>
  status >= 500 || (status >= 400 && !REFUSES.has(status))
    ? { kind: 'failed', code: 'unreachable', maybeDone: true, said: error }
    : { kind: 'refused', message: error }

/** What was sent so far. */
interface Sent {
  /** The call itself went out, and nobody said that it did nothing. */
  open: boolean
  pending?: Pending | undefined
}

/**
 * The newer way: one request, and when the server asks, the same call again with the answer. The server said itself that the
 * first one did nothing yet. The same call goes out once more when the server refused its headers, which is before any work:
 * then its tools are read again first. `null`: it doesn't know this way, and did nothing.
 */
async function askedAgain(
  server: Conversation,
  { name, args, schema }: Call,
  { ask, from, listed }: Asking,
  signal: AbortSignal,
  sent: Sent,
): Promise<McpAnswer | null> {
  let pending: Pending = from ?? { round: 0, params: {} }
  server.withoutGreeting(pending.round)
  let inHeaders = headerParams(schema)
  let readAgain = false
  for (;;) {
    signal.throwIfAborted()
    // Such a tool isn't one that a client may call.
    if (!inHeaders) throw new McpError('changed', false)
    sent.open = true
    sent.pending = pending
    const params = { name, arguments: args, ...pending.params, _meta: STATELESS_META }
    const reply = await server.ask('tools/call', params, inHeaders)
    if (!('result' in reply)) {
      if (!isHeaderMismatch(reply))
        return pending.round === 0 && knowsNoStateless(reply) ? null : refused(reply)
      sent.open = false
      if (readAgain || !listed)
        return { kind: 'failed', code: 'mismatch', maybeDone: false, said: reply.error }
      readAgain = true
      let now: unknown
      try {
        now = listed(await listStateless(server))
      } catch (caught) {
        const error = readable(caught, signal)
        if (!(error instanceof McpError) || error.code === 'token') throw error
        return { kind: 'failed', code: 'mismatch', maybeDone: false, said: reply.error }
      }
      if (now === null) throw new McpError('changed', false)
      inHeaders = headerParams(now)
      continue
    }
    if (!isKnownResult(reply.result)) throw new McpError('unreadable')
    const next = await afterResult(server, reply.result, pending.round, ask, signal, sent)
    if ('kind' in next) return next
    pending = next
  }
}

/** The whole answer to a call, or how it goes on once the person was asked what the server wants to know. */
async function afterResult(
  server: Conversation,
  result: unknown,
  round: number,
  ask: McpAsk | undefined,
  signal: AbortSignal,
  sent: Sent,
): Promise<McpAnswer | Pending> {
  const wanted = inputWanted(result)
  if (wanted === null) return { kind: 'result', result }
  // It waits, so it has done nothing, whatever else stands in its answer.
  sent.open = false
  if (wanted === 'unreadable' || !ask)
    return { kind: 'failed', code: 'unreadable', maybeDone: false }
  if (round >= MAX_ROUNDS) return { kind: 'failed', code: 'questions', maybeDone: false }
  const { one } = wanted
  const answer = one
    ? await server.budget.during(() => ask(one.params, signal))
    : ({ action: 'cancel' } as const)
  return { round: round + 1, params: answered(wanted, answer) }
}

/**
 * Calls one tool once. It never fails with an error, and says whether the tool may have run. The call goes out a second time
 * only after the server said that the first did nothing: it needs the other way to ask, or it waits for an answer.
 */
export async function callMcpTool(
  target: McpTarget,
  tool: Call,
  signal: AbortSignal,
  net?: PinnedDeps,
  asking?: Asking,
): Promise<McpAnswer> {
  const sent: Sent = { open: false }
  const talks: Conversation[] = []
  const talk = () => {
    const server = new Conversation(target, MCP_CALL_MS, signal, net, asking?.ask)
    talks.push(server)
    return server
  }
  const newer = (how: Asking) => askedAgain(talk(), tool, how, signal, sent)
  try {
    if (asking?.stateless || asking?.from) {
      const answer = await newer(asking)
      if (answer) return answer
      asking.learned(false)
      sent.open = false
    }
    const server = talk()
    await server.greet()
    signal.throwIfAborted()
    sent.open = true
    sent.pending = undefined
    const reply = await server.ask('tools/call', { name: tool.name, arguments: tool.args })
    if ('result' in reply) {
      // Some greet, and ask in the newer way all the same.
      const next = await afterResult(server, reply.result, 0, asking?.ask, signal, sent)
      if ('kind' in next) return next
      asking!.learned(true)
      return (await newer({ ...asking!, from: next })) ?? refused({ error: '' })
    }
    // Tried once: a server that knew neither way would be asked for ever.
    if (!asking || asking.stateless || !wantsForm(reply)) return refused(reply)
    sent.open = false
    asking.learned(true)
    return (await newer(asking)) ?? refused(reply)
  } catch (caught) {
    const error = readable(caught, signal)
    const { pending } = sent
    const goesOn = pending && pending.round > 0 ? { pending } : {}
    if (!(error instanceof McpError))
      return { kind: 'failed', code: 'stopped', maybeDone: sent.open }
    return { kind: 'failed', code: error.code, maybeDone: sent.open && error.maybeDone, ...goesOn }
  } finally {
    for (const server of talks) server.end()
  }
}
