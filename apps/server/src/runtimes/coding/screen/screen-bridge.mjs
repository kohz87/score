// What a coding program starts to use the screen Score lends it (decision 249), or the notes of its agent: it passes whole messages
// between the program and Score's private socket, and decides nothing. Without the line every request gets an error, so no call waits
// for ever. Usage: node screen-bridge.mjs <the launch's ticket> [memory]. Node built-ins only: it runs beside the program, not in Score.
import { closeSync, constants, openSync, readSync } from 'node:fs'
import net from 'node:net'

/** Score takes no longer frame (`MAX_FRAME_BYTES` in ask-session.ts). */
const MAX_FRAME_BYTES = 1024 * 1024
/** From Score, with a picture in it. */
const MAX_ANSWER_CHARS = 8 * 1024 * 1024

const [, , TICKET, WHAT] = process.argv
const [GONE, TOO_LONG] =
  WHAT === 'memory'
    ? ['Score can’t be reached any more, so nothing was noted.', 'This is too long for a note.']
    : ['The screen isn’t there any more.', 'This is too long for the screen.']

/** A file, or a pipe that gives it once: an empty one fails here instead of being waited for. */
function readTicket() {
  const at = openSync(TICKET, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const bytes = Buffer.alloc(4096)
    return JSON.parse(bytes.toString('utf8', 0, readSync(at, bytes)))
  } finally {
    closeSync(at)
  }
}

/** Calls `each` for every whole line. False: a line without an end got too long. */
function lines(max, each) {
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

const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const fail = (id, message) => write({ jsonrpc: '2.0', id, error: { code: -32000, message } })

/** Requests of the program without an answer yet. */
const open = new Set()
/** `null`: not yet; what came meanwhile waits in `early`. */
let ready = null
let early = []
let socket

function lost() {
  if (ready === false) return
  ready = false
  for (const id of open) fail(id, GONE)
  open.clear()
  early = []
  socket?.destroy()
}

try {
  const ticket = readTicket()
  socket = net.connect(ticket.socket)
  socket.setEncoding('utf8')
  socket.on('connect', () =>
    socket.write(`${JSON.stringify({ t: 'hello', token: ticket.token })}\n`),
  )
  socket.on('error', lost)
  socket.on('close', lost)
  const add = lines(MAX_ANSWER_CHARS, (line) => {
    const frame = parsed(line)
    if (frame?.t === 'ok' && ready === null) {
      ready = true
      for (const waiting of early) socket.write(waiting)
      early = []
    } else if (frame?.t === 'm' && frame.m) {
      open.delete(frame.m.id)
      write(frame.m)
    }
  })
  socket.on('data', (chunk) => {
    if (!add(chunk)) lost()
  })
} catch {
  lost()
}

function heard({ id, method, params }) {
  const asks = id !== undefined && id !== null
  if (typeof method !== 'string') return
  const frame = `${JSON.stringify({ t: 'm', m: { ...(asks ? { id } : {}), method, params } })}\n`
  if (ready === false || Buffer.byteLength(frame) > MAX_FRAME_BYTES) {
    if (asks) fail(id, ready === false ? GONE : TOO_LONG)
    return
  }
  if (asks) open.add(id)
  if (ready) socket.write(frame)
  else early.push(frame)
}

const add = lines(4 * MAX_FRAME_BYTES, (line) => {
  const message = parsed(line)
  if (message) heard(message)
})
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  if (!add(chunk)) process.exit(1)
})
process.stdin.on('end', () => process.exit(0))
process.stdout.on('error', () => process.exit(0))
