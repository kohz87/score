// The program inside a desk's box, run by Node with one argument: the plan that `start.ts` or `desktop.ts` wrote. It starts
// the screen and the browser, or in its place a desktop and the "driver" that operates it, and passes bytes on; it understands none of them. When one part ends, all of it ends, and the code says
// which. Nothing is started again in here. (Outside the box nothing runs this but its tests, with made-up programs.)
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, writeFileSync, writeSync } from 'node:fs'
import { connect, createServer } from 'node:net'

const ENDED = 0
const NO_PLAN = 10
const SCREEN = 11
const BROWSER = 12
const PASSAGE = 13
const BUS = 14
const WINDOWS = 15

const SCREEN_MS = 10_000
const KEPT = 2000
/** So long a new client of the control line waits for the end of the one before. */
const TURN_MS = 1000

const children = []
let ready = false
let said = ''
let leaving = false
/** The code of the first part that ended. */
let first = null

function end(code) {
  // Only what was said before any page was open: later it could be from a page.
  if (!ready && said) writeSync(2, said)
  for (const child of children) child.kill('SIGKILL')
  process.exit(code)
}
process.on('uncaughtException', () => end(PASSAGE))

function start({ file, args }, env, stdio, code) {
  const child = spawn(file, args, { env, stdio })
  children.push(child)
  child.on('error', (error) => {
    said += error.code ?? ''
    end(code)
  })
  child.on('exit', () => {
    first ??= leaving ? ENDED : code
    // What it said last can come after its end. A program of its own that still holds the pipe isn't waited for.
    setTimeout(() => end(first), ready ? 0 : 100)
  })
  // Read to the end, so that it never waits for us.
  child.stderr.on('data', (piece) => {
    if (!ready) said = (said + piece.toString('latin1')).slice(-KEPT)
  })
  // They break when the program dies. Unhandled, that would end this program first and hide which one it was.
  for (const stream of child.stdio) stream?.on('error', () => undefined)
  return child
}

/** Until the files or sockets that a part makes are there. */
async function made({ makes }, code) {
  for (const until = Date.now() + SCREEN_MS; !makes.every((path) => existsSync(path));) {
    if (Date.now() > until) end(code)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const listen = (server, where) =>
  new Promise((resolve) => {
    server.on('error', () => end(PASSAGE))
    server.listen(where, () => {
      if (typeof where === 'string') chmodSync(where, 0o600)
      resolve()
    })
  })

/** From the box's own 127.0.0.1 to Score's proxy. */
const toProxy = (socket) =>
  createServer({ allowHalfOpen: true }, (inside) => {
    const outside = connect({ path: socket, allowHalfOpen: true })
    for (const [one, other] of [
      [inside, outside],
      [outside, inside],
    ]) {
      one.pipe(other)
      one.on('error', () => other.destroy())
      // What was already taken is still written.
      one.on('close', () => other.destroySoon())
    }
  })

/**
 * The control line of the browser or the driver for one client at a time. Messages end with one byte, the `mark`, and none
 * is cut by a change of client.
 */
function controlLine(toBrowser, fromBrowser, mark) {
  let client = null
  /** Score closes its line and opens the next at once: that one can be here before the end of the first is heard. */
  let next = null
  let halfSaid = false
  let halfHeard = false
  let skip = false

  fromBrowser.on('data', (piece) => {
    halfHeard = piece.at(-1) !== mark
    if (client === null) return
    let rest = piece
    if (skip) {
      const at = piece.indexOf(mark)
      if (at < 0) return
      skip = false
      rest = piece.subarray(at + 1)
    }
    if (!client.write(rest)) fromBrowser.pause()
  })
  toBrowser.on('drain', () => client?.resume())

  function take(socket) {
    client = socket
    skip = halfHeard
    if (toBrowser.writableNeedDrain) socket.pause()
    socket.on('data', (piece) => {
      halfSaid = piece.at(-1) !== mark
      if (!toBrowser.write(piece)) socket.pause()
    })
    socket.on('drain', () => fromBrowser.resume())
    socket.on('close', () => {
      client = null
      if (halfSaid) toBrowser.write(Buffer.of(mark))
      halfSaid = false
      fromBrowser.resume()
      if (next === null) return
      const { socket: one, late } = next
      next = null
      clearTimeout(late)
      take(one)
    })
  }
  return createServer((socket) => {
    socket.on('error', () => undefined)
    if (client === null) return take(socket)
    if (next !== null) return socket.destroy()
    const late = setTimeout(() => socket.destroy(), TURN_MS)
    next = { socket, late }
    socket.on('close', () => {
      clearTimeout(late)
      if (next?.socket === socket) next = null
    })
  })
}

function readPlan() {
  try {
    const plan = JSON.parse(process.argv[2])
    const desktop = plan.driver && plan.bus && plan.windows
    // A driver without the box's own bus would look for another one. And where there is one already, this is no box.
    const bus = 'DBUS_SESSION_BUS_ADDRESS'
    if (desktop && (!plan.env?.[bus] || process.env[bus] !== undefined)) return end(NO_PLAN)
    if (process.argv.length === 3 && plan.screen && (plan.browser || desktop)) return plan
  } catch {
    // Told by the code.
  }
  return end(NO_PLAN)
}

const plan = readPlan()
Object.assign(process.env, plan.env)
process.umask(0o077)
mkdirSync(plan.home, { recursive: true })
mkdirSync(plan.displays, { recursive: true })
// X wants its folder open to all users. In the box there is only one.
chmodSync(plan.displays, 0o1777)

// Programs of a desktop begin where they can write.
if (plan.driver) process.chdir(plan.home)

for (const { path, text } of plan.files ?? []) writeFileSync(path, text, { mode: 0o600 })

const SILENT = ['ignore', 'ignore', 'pipe']
start(plan.screen, process.env, SILENT, SCREEN)
await made(plan.screen, SCREEN)
const env = { ...process.env, DISPLAY: plan.display }
if (plan.driver) {
  start(plan.bus, env, SILENT, BUS)
  await made(plan.bus, BUS)
  start(plan.windows, env, SILENT, WINDOWS)
}

await listen(toProxy(plan.proxy.socket), { host: '127.0.0.1', port: plan.proxy.port })

const browser = plan.driver
  ? start(plan.driver, { ...env, ...plan.driver.env }, ['pipe', 'pipe', 'pipe'], BROWSER)
  : start(plan.browser, env, [...SILENT, 'pipe', 'pipe'], BROWSER)
const [mark, to, from] = plan.driver
  ? [10, browser.stdin, browser.stdout]
  : [0, browser.stdio[3], browser.stdio[4]]
const line = controlLine(to, from, mark)
// It is there when it has answered something, whatever it says. A browser that can't start is told apart by that.
to.write(plan.hello)
await new Promise((resolve) => {
  from.on('data', function heard(piece) {
    if (piece.at(-1) !== mark) return
    from.off('data', heard)
    resolve()
  })
})
if (plan.thanks) to.write(plan.thanks)
await listen(line, plan.control)

// Whoever connects here asks for a quiet end: the browser gets time to store its sign-ins.
const asked = createServer((socket) => {
  socket.on('error', () => undefined)
  socket.destroy()
  leaving = true
  browser.kill('SIGTERM')
})
await listen(asked, plan.end)

if (first === null) {
  ready = true
  writeSync(1, 'ready\n')
}
