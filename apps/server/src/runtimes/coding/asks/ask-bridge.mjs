// What Claude Code starts to put its permission questions to Score (RT.CC-11): an MCP server on stdio with the one tool
// `ask`, and a line to Score's private socket. It decides nothing: whatever goes wrong here is a "deny".
// Usage: node ask-bridge.mjs <the launch's ticket file>. Node built-ins only: it runs beside the program, not in Score.
import { readFileSync } from 'node:fs'
import net from 'node:net'

/** More than Score takes for one question (`MAX_FRAME_BYTES` in ask-socket.ts), so it needn't be sent. */
const MAX_FRAME_BYTES = 1024 * 1024
/** One line of the program: a file it wants to write stands in it whole. */
const MAX_LINE_CHARS = 32 * 1024 * 1024

const GONE = 'Score can’t ask anybody right now, so this wasn’t allowed.'
const TOO_LONG =
  'This is too long to show a person. Write it to a file in the workspace or split it, then try again.'
const ODD = 'Score couldn’t read this question, so it wasn’t allowed.'

/** Calls `each` for every whole line. False: a line without an end got too long. */
function lines(max, each) {
  // Kept in pieces: joining a long line anew for every piece would take minutes.
  let pieces = []
  let size = 0
  return (chunk) => {
    const [first, ...more] = chunk.split('\n')
    pieces.push(first)
    size += first.length
    for (const next of more) {
      const line = pieces.join('')
      if (line.trim() !== '') each(line)
      pieces = [next]
      size = next.length
    }
    return size <= max
  }
}

function parsed(line) {
  try {
    const value = JSON.parse(line)
    return value !== null && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

// ---- the program's side ----
const write = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
const say = (id, decision) =>
  write({ id, result: { content: [{ type: 'text', text: JSON.stringify(decision) }] } })
const deny = (id, message) => say(id, { behavior: 'deny', message })

// ---- Score's side ----
/** The question's number on the socket, and the request of the program it answers. */
const open = new Map()
let count = 0
/** `null`: not yet; what was asked meanwhile waits in `early`. */
let ready = null
let early = []
let socket

function lost() {
  if (ready === false) return
  ready = false
  for (const id of open.values()) deny(id, GONE)
  open.clear()
  early = []
  socket?.destroy()
}

try {
  const ticket = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  socket = net.connect(ticket.socket)
  socket.setEncoding('utf8')
  socket.on('connect', () =>
    socket.write(`${JSON.stringify({ t: 'hello', token: ticket.token })}\n`),
  )
  socket.on('error', lost)
  socket.on('close', lost)
  const add = lines(MAX_FRAME_BYTES, (line) => {
    const frame = parsed(line)
    if (frame?.t === 'ok' && ready === null) {
      ready = true
      for (const waiting of early) socket.write(waiting)
      early = []
    } else if (frame?.t === 'answer' && open.has(frame.n)) {
      const id = open.get(frame.n)
      open.delete(frame.n)
      // Exactly the one word, or it is a "no".
      if (frame.behavior === 'allow')
        say(id, { behavior: 'allow', ...(frame.input ? { updatedInput: frame.input } : {}) })
      else deny(id, typeof frame.message === 'string' ? frame.message : GONE)
    }
  })
  socket.on('data', (chunk) => {
    if (!add(chunk)) lost()
  })
} catch {
  lost()
}

function ask(id, params) {
  const { tool_name: tool, input, tool_use_id: use } = params?.arguments ?? {}
  if (params?.name !== 'ask' || typeof tool !== 'string' || typeof use !== 'string')
    return deny(id, ODD)
  if (ready === false) return deny(id, GONE)
  const n = (count += 1)
  const frame = `${JSON.stringify({ t: 'ask', n, tool, use, input })}\n`
  if (Buffer.byteLength(frame) > MAX_FRAME_BYTES) return deny(id, TOO_LONG)
  open.set(n, id)
  if (ready) socket.write(frame)
  else early.push(frame)
}

const TOOL = {
  name: 'ask',
  description: 'Asks the person in Score whether a tool may be used.',
  inputSchema: {
    type: 'object',
    properties: {
      tool_name: { type: 'string' },
      input: { type: 'object' },
      tool_use_id: { type: 'string' },
    },
    required: ['tool_name', 'input', 'tool_use_id'],
  },
}

function heard(message) {
  const { id, method, params } = message
  if (id === undefined || id === null) {
    // The program doesn't wait for this answer any more: its card must not stay open.
    if (method === 'notifications/cancelled')
      for (const [n, asked] of open)
        if (asked === params?.requestId) {
          open.delete(n)
          if (ready) socket.write(`${JSON.stringify({ t: 'gone', n })}\n`)
        }
    return
  }
  if (typeof method !== 'string') return
  if (method === 'initialize')
    write({
      id,
      result: {
        protocolVersion:
          typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'score', version: '1' },
      },
    })
  else if (method === 'tools/list') write({ id, result: { tools: [TOOL] } })
  else if (method === 'tools/call') ask(id, params)
  // `server/discover` comes before `initialize`; an empty result sends the program on to that.
  else if (method === 'server/discover' || method === 'ping') write({ id, result: {} })
  else write({ id, error: { code: -32601, message: 'Unknown method' } })
}

const add = lines(MAX_LINE_CHARS, (line) => {
  const message = parsed(line)
  if (message) heard(message)
})
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  if (!add(chunk)) process.exit(1)
})
process.stdin.on('end', () => process.exit(0))
process.stdout.on('error', () => process.exit(0))
