import {
  allTools,
  GREETING,
  isObject,
  MAX_ASKED_BACK,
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

// MCP over the program's own input and output, one message a line, with the limits that a server at an address has. What the
// program asks for is refused, nothing is sent twice, and a line that is too long ends the program.

type Json = Record<string, unknown>
const NEWLINE = 10
/** Lines that are no message at all: a program that writes its log there. */
const MAX_STRAY = 1000

export interface Line {
  /** A piece of what it wrote. */
  take(piece: Buffer): void
  /** Greets it; `ms` for all of that. */
  greet(ms: number): Promise<void>
  tools(): Promise<unknown[]>
  /** Never fails with an error, and says whether the tool may have run. */
  call(tool: { name: string; args: Json }, signal: AbortSignal): Promise<McpAnswer>
  /** The program is gone, or will be: whoever waits hears it. */
  end(why?: McpError): void
}

export function createLine(deps: {
  clock: Clock
  /** Writes to the program. */
  say(this: void, text: string): void
  /** It broke a rule, or didn't answer in time: nobody knows what it does now, so it has to be ended. */
  broke(this: void, why: McpError): void
}): Line {
  const { clock, say, broke } = deps
  const waiting = new Map<number, (reply: Reply | McpError) => void>()
  let over: McpError | null = null
  let pieces: Buffer[] = []
  let size = 0
  let last = 0
  let askedBack = 0
  let stray = 0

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

  function hear(message: unknown): void {
    if (!isObject(message)) return
    const { id } = message
    if ('method' in message) {
      if (typeof id !== 'string' && typeof id !== 'number') return
      askedBack += 1
      if (askedBack > MAX_ASKED_BACK) return fail(new McpError('unreadable'))
      const said =
        message['method'] === 'ping'
          ? { result: {} }
          : { error: { code: -32601, message: 'Not supported' } }
      return send({ id, ...said })
    }
    const settle = typeof id === 'number' ? waiting.get(id) : undefined
    if (!settle) return
    askedBack = 0
    if ('result' in message) return settle({ result: message['result'] })
    const error = message['error']
    if (!isObject(error)) return
    settle({ error: typeof error['message'] === 'string' ? error['message'] : '' })
  }
  function read(line: string): void {
    if (line.trim() === '') return
    let sent: unknown
    try {
      sent = JSON.parse(line)
    } catch {
      stray += 1
      if (stray > MAX_STRAY) fail(new McpError('unreadable'))
      return
    }
    for (const message of Array.isArray(sent) ? sent : [sent]) if (!over) hear(message)
  }

  /** One request. It ends with the answer, the end of the program, the time, or the caller's signal. */
  async function ask(method: string, params: Json, ms: number, signal?: AbortSignal) {
    if (over) throw over
    signal?.throwIfAborted()
    const id = (last += 1)
    const timer = new AbortController()
    const answer = new Promise<Reply | McpError>((resolve) => waiting.set(id, resolve))
    const stopped = Promise.withResolvers<'stopped'>()
    const stop = () => stopped.resolve('stopped')
    signal?.addEventListener('abort', stop, { once: true })
    send({ id, method, params })
    const late = waited(clock, ms, timer.signal).then((passed) =>
      // Ended because there is an answer: then this one says nothing.
      passed ? ('late' as const) : new Promise<never>(() => {}),
    )
    const said = await Promise.race([answer, stopped.promise, late])
    timer.abort()
    signal?.removeEventListener('abort', stop)
    waiting.delete(id)
    if (said === 'stopped') {
      if (!over) send({ method: 'notifications/cancelled', params: { requestId: id } })
      throw new DOMException('Stopped', 'AbortError')
    }
    if (said === 'late') {
      const why = new McpError('timeout')
      fail(why)
      throw why
    }
    if (said instanceof Error) throw said
    return said
  }

  return {
    take(piece) {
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
    async call({ name, args }, signal) {
      const sent = !over && !signal.aborted
      try {
        const reply = await ask('tools/call', { name, arguments: args }, MCP_CALL_MS, signal)
        return 'result' in reply
          ? { kind: 'result', result: reply.result }
          : { kind: 'refused', message: reply.error }
      } catch (error) {
        const code = error instanceof McpError ? error.code : 'stopped'
        return { kind: 'failed', code, maybeDone: sent }
      }
    },
    end,
  }
}
