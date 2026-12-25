import { inputWanted, MAX_ROUNDS, type McpAsk } from '../net/mcp-elicit.ts'
import {
  allTools,
  GREETING,
  isObject,
  MCP_CALL_MS,
  MCP_LIST_MS,
  MCP_MAX_BYTES,
  McpError,
  versionIn,
  type McpAnswer,
  type Reply,
} from '../net/mcp-client.ts'
import { waited } from '../runtimes/score/sandbox/docker-client.ts'
import type { Clock } from '../runtimes/score/types.ts'
import { createPace, type Pace } from './pace.ts'

// MCP over the program's own input and output, one message a line, with the limits that a server at an address has. What the
// program asks for is refused, but for a question to the person inside a call (RT.R3-31); nothing is sent twice, and a line that
// is too long or more than its pace ends the program. A tool that takes too long ends only its own call, as long as the
// program still answers a ping.

type Json = Record<string, unknown>
const NEWLINE = 10
/** For a program that didn't answer a call in time to say that it is still there. */
export const PING_MS = 10_000

export interface Line {
  /** A piece of what it wrote. */
  take(piece: Buffer): void
  /** Greets it; `ms` for all of that. */
  greet(ms: number): Promise<void>
  tools(): Promise<unknown[]>
  /** Never fails with an error, and says whether the tool may have run. */
  call(tool: { name: string; args: Json }, signal: AbortSignal, ask?: McpAsk): Promise<McpAnswer>
  /** It writes more than Score can read, wherever. */
  flood(): void
  /** The program is gone, or will be: whoever waits hears it. */
  end(why?: McpError): void
}
interface OpenCall {
  ask: McpAsk | undefined
  /** A question of it that waits for an answer. */
  asked: Promise<unknown> | null
  questions: number
  /** The call has ended: nobody needs an answer any more. */
  over: AbortController
}
const TOO_MUCH = 'The program wrote more than Score can read, so Score stopped it.'

export function createLine(deps: {
  clock: Clock
  /** Writes to the program. */
  say(this: void, text: string): void
  /** It broke a rule, or didn't answer in time: nobody knows what it does now, so it has to be ended. */
  broke(this: void, why: McpError): void
  /** Shared with what it writes beside its answers. */
  pace?: Pace
}): Line {
  const { clock, say, broke, pace = createPace(deps.clock) } = deps
  const waiting = new Map<number, (reply: Reply | McpError) => void>()
  /** The calls of tools that run, and who may answer a question of each. */
  const calls = new Map<number, OpenCall>()
  let over: McpError | null = null
  let pieces: Buffer[] = []
  let size = 0
  let last = 0
  let pinging = false

  const send = (message: Json) => say(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  function end(why = new McpError('program')): void {
    if (over) return
    over = why
    pieces = []
    for (const settle of waiting.values()) settle(why)
    waiting.clear()
  }
  function fail(why: McpError): void {
    if (over) return
    end(why)
    broke(why)
  }

  /**
   * A line doesn't say which call a question belongs to. With one call open there is no doubt; with more, a person could say
   * yes to one thing and the program do another, so nobody is asked.
   */
  function question(id: string | number, params: Json): void {
    const [only] = calls.values()
    const decline = () => send({ id, result: { action: 'decline' } })
    if (!only?.ask || calls.size !== 1 || only.asked || only.questions >= MAX_ROUNDS)
      return decline()
    only.questions += 1
    only.asked = only
      .ask(params, only.over.signal)
      .then((answer) => {
        if (!over && !only.over.signal.aborted) send({ id, result: { ...answer } })
      })
      .catch(() => {})
      .finally(() => (only.asked = null))
  }

  function hear(message: unknown): void {
    if (!isObject(message)) return
    const { id } = message
    if ('method' in message) {
      if (typeof id !== 'string' && typeof id !== 'number') return
      if (!pace('asks', 1)) return fail(new McpError('unreadable'))
      if (message['method'] === 'elicitation/create' && isObject(message['params']) && calls.size)
        return question(id, message['params'])
      const said =
        message['method'] === 'ping'
          ? { result: {} }
          : { error: { code: -32601, message: 'Not supported' } }
      return send({ id, ...said })
    }
    const settle = typeof id === 'number' ? waiting.get(id) : undefined
    if (!settle) return
    if ('result' in message) return settle({ result: message['result'] })
    const error = message['error']
    if (!isObject(error)) return
    settle({ error: typeof error['message'] === 'string' ? error['message'] : '' })
  }
  const tooMuch = () => fail(new McpError('unreadable', true, TOO_MUCH))
  function read(line: string): void {
    // Any line counts, whatever is in it.
    if (!pace('messages', 1)) return tooMuch()
    if (line.trim() === '') return
    let sent: unknown
    try {
      sent = JSON.parse(line)
    } catch {
      // No message at all: a program that writes its log there.
      return
    }
    if (!Array.isArray(sent)) return hear(sent)
    if (!pace('messages', sent.length)) return tooMuch()
    for (const message of sent) if (!over) hear(message)
  }

  /** A call took too long. One that still answers goes on for everybody else; another one hangs. */
  function stillThere(): void {
    if (over || pinging) return
    pinging = true
    ask('ping', {}, PING_MS)
      .catch((error: unknown) => {
        if (error instanceof McpError && error.code === 'timeout') fail(error)
      })
      .finally(() => (pinging = false))
  }

  /** One request. It ends with the answer, the end of the program, the time, or the caller's signal. */
  async function ask(method: string, params: Json, ms: number, signal?: AbortSignal, may?: McpAsk) {
    if (over) throw over
    signal?.throwIfAborted()
    const id = (last += 1)
    const call: OpenCall = { ask: may, asked: null, questions: 0, over: new AbortController() }
    if (method === 'tools/call') calls.set(id, call)
    const answer = new Promise<Reply | McpError>((resolve) => waiting.set(id, resolve))
    const stopped = Promise.withResolvers<'stopped'>()
    const stop = () => stopped.resolve('stopped')
    signal?.addEventListener('abort', stop, { once: true })
    send({ id, method, params })
    let said: Reply | McpError | 'stopped' | 'late'
    let questions: number
    do {
      // While a person is asked the time stands still; after that the program has as long again.
      if (call.asked) await Promise.race([answer, stopped.promise, call.asked])
      questions = call.questions
      const timer = new AbortController()
      const late = waited(clock, ms, timer.signal).then((passed) =>
        // Ended because there is an answer: then this one says nothing.
        passed ? ('late' as const) : new Promise<never>(() => {}),
      )
      said = await Promise.race([answer, stopped.promise, late])
      timer.abort()
    } while (said === 'late' && (call.asked || call.questions !== questions))
    calls.delete(id)
    call.over.abort()
    signal?.removeEventListener('abort', stop)
    waiting.delete(id)
    // The greeting is the one request that may not be cancelled.
    if (typeof said === 'string' && !over && method !== 'initialize')
      send({ method: 'notifications/cancelled', params: { requestId: id } })
    if (said === 'stopped') throw new DOMException('Stopped', 'AbortError')
    if (said === 'late') {
      if (method !== 'initialize' && method !== 'ping') stillThere()
      throw new McpError('timeout')
    }
    if (said instanceof Error) throw said
    return said
  }

  return {
    take(piece) {
      if (!over && !pace('bytes', piece.length)) return tooMuch()
      let rest = piece
      while (!over) {
        const at = rest.indexOf(NEWLINE)
        const part = at < 0 ? rest : rest.subarray(0, at)
        size += part.length
        if (size > MCP_MAX_BYTES) return fail(new McpError('unreadable'))
        pieces.push(part)
        if (at < 0) return
        const line = Buffer.concat(pieces).toString('utf8')
        pieces = []
        size = 0
        rest = rest.subarray(at + 1)
        read(line)
      }
    },
    async greet(ms) {
      versionIn(await ask('initialize', GREETING, ms))
      send({ method: 'notifications/initialized' })
    },
    tools() {
      const until = clock.now() + MCP_LIST_MS
      return allTools((method, params) => ask(method, params, Math.max(0, until - clock.now())))
    },
    async call({ name, args }, signal, may) {
      const sent = !over && !signal.aborted
      try {
        const reply = await ask('tools/call', { name, arguments: args }, MCP_CALL_MS, signal, may)
        if (!('result' in reply)) return { kind: 'refused', message: reply.error }
        // The newer way to ask, which no program was greeted for: it waits, so nothing was done.
        if (inputWanted(reply.result) !== null)
          return { kind: 'failed', code: 'unreadable', maybeDone: false }
        return { kind: 'result', result: reply.result }
      } catch (error) {
        const code = error instanceof McpError ? error.code : 'stopped'
        return { kind: 'failed', code, maybeDone: sent }
      }
    },
    flood: tooMuch,
    end,
  }
}
