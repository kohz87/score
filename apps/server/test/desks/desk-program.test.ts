import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, lstatSync, readFileSync, statSync } from 'node:fs'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { DESK_PROGRAM } from '../../src/desks/box/start.ts'
import { programs } from './made-up.ts'

// `desk.mjs` itself, started by plain Node with made-up programs: a "screen" that makes its two files, and a "browser" that
// answers on its two pipes. No screen, no browser, no box.

const SCREEN = `
const fs = require('node:fs'), net = require('node:net')
const [log, ...makes] = process.argv.slice(2)
fs.appendFileSync(log, 'screen\\n')
setTimeout(() => { for (const path of makes) net.createServer().listen(path) }, 50)
process.on('SIGUSR1', () => process.exit(1))
fs.writeFileSync(log + '.screen', String(process.pid))
`
/** Echoes each message; "flood <n>" sends n bytes; "die" ends it. */
const BROWSER = `
const fs = require('node:fs')
const [log, socket] = process.argv.slice(2)
fs.appendFileSync(log, 'browser ' + process.env.DISPLAY + ' ' + fs.existsSync(socket) + '\\n')
fs.writeFileSync(log + '.browser', String(process.pid))
const { Socket } = require('node:net')
const input = new Socket({ fd: 3 }), output = new Socket({ fd: 4 })
let text = '', taken = 0
process.on('SIGTERM', () => { fs.appendFileSync(log, 'quiet end\\n'); process.exit(0) })
input.on('data', (piece) => {
  taken += piece.length
  const parts = (text + piece.toString('latin1')).split('\\0')
  text = parts.pop()
  if (text.length > 1e6) text = ''
  for (const part of parts) {
    if (part === 'die') process.exit(3)
    if (part === 'half') output.write('half of')
    else if (part === 'taken') output.write(taken + '\\0')
    else if (part.startsWith('flood ')) {
      let left = Number(part.slice(6))
      const go = () => { while (left > 0) { left -= 65536; if (!output.write(Buffer.alloc(65536, left > 0 ? 'x' : '\\0'))) return output.once('drain', go) } }
      go()
    } else output.write('echo ' + part + '\\0')
  }
})
`

const HELLO = 'hello\0'

const open: { kill(): void }[] = []
afterEach(() => open.splice(0).forEach((one) => one.kill()))

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  server.close()
  return port
}

async function desk(change: (plan: Record<string, unknown>) => void = () => undefined) {
  const folder = programs({ 'screen.cjs': SCREEN, 'browser.cjs': BROWSER })
  const at = (name: string) => join(folder, name)
  const log = at('log')
  const [rfb, display] = [at('box/rfb.sock'), at('X1')]
  const plan = {
    ...{ home: at('home'), display: ':1', displays: at('displays') },
    screen: { file: process.execPath, args: [at('screen.cjs'), log, rfb, display], makes: [rfb, display] }, // prettier-ignore
    browser: { file: process.execPath, args: [at('browser.cjs'), log, rfb] },
    proxy: { port: await freePort(), socket: at('box/proxy.sock') },
    ...{ control: at('box/control.sock'), end: at('box/end.sock'), hello: HELLO },
  }
  change(plan)
  const child = spawn(process.execPath, [DESK_PROGRAM, JSON.stringify(plan)], { stdio: 'pipe' })
  const pid = (name: string) => Number(readFileSync(`${log}.${name}`, 'utf8'))
  open.push({
    kill() {
      child.kill('SIGKILL')
      for (const name of ['screen', 'browser'])
        try {
          process.kill(pid(name), 'SIGKILL')
        } catch {
          // It never began, or is gone, as it should be.
        }
    },
  })
  let out = ''
  let err = ''
  child.stdout.on('data', (piece: Buffer) => (out += piece.toString()))
  child.stderr.on('data', (piece: Buffer) => (err += piece.toString()))
  const ended = once(child, 'close').then(([code]) => code as number)
  const ready = async () => {
    await expect.poll(() => out, { interval: 5 }).toBe('ready\n')
    // The made-up programs may still be starting.
    await expect.poll(() => existsSync(`${log}.browser`), { interval: 5 }).toBe(true)
  }
  const lives = (name: string) => existsSync(`/proc/${pid(name)}/fd`)
  return { ...{ plan, log, pid, ended, ready, lives, child }, said: () => ({ out, err }) }
}

/** What comes on a socket, message by message. */
function line(path: string) {
  const socket = connect(path)
  open.push({ kill: () => socket.destroy() })
  let text = ''
  const got: string[] = []
  socket.on('error', () => undefined)
  socket.on('data', (piece: Buffer) => {
    const parts = (text + piece.toString('latin1')).split('\0')
    text = parts.pop()!
    got.push(...parts)
  })
  return { socket, got, say: (what: string) => void socket.write(`${what}\0`) }
}
const closed = (socket: Socket) => (socket.destroyed ? Promise.resolve() : once(socket, 'close'))

test('the screen first, then the browser on it; the control line is for its owner and for one at a time', async () => {
  const from = performance.now()
  const { plan, log, ready, ended, lives } = await desk()
  await ready()
  console.info(`desk.mjs with made-up programs, ready after ${Math.round(performance.now() - from)} ms`) // prettier-ignore
  const first = line(plan.control)
  first.say('one')
  await expect.poll(() => first.got).toEqual(['echo one'])
  expect(readFileSync(log, 'utf8')).toBe('screen\nbrowser :1 true\n')
  for (const path of [plan.control, plan.end]) expect(statSync(path).mode & 0o777).toBe(0o600)
  expect(lstatSync(plan.home).mode & 0o777).toBe(0o700)

  const second = line(plan.control)
  await closed(second.socket)
  expect(second.got).toEqual([])
  first.say('two')
  await expect.poll(() => first.got).toEqual(['echo one', 'echo two'])

  // A message cut by a change of client harms neither side's next one.
  first.say('half')
  first.socket.write('cut off he')
  await new Promise((resolve) => setTimeout(resolve, 100))
  first.socket.destroy()
  await expect
    .poll(async () => {
      const next = line(plan.control)
      next.say('three')
      await Promise.race([closed(next.socket), new Promise((r) => setTimeout(r, 300))])
      return next.got.at(-1) ?? null
    })
    .toBe('echo three')

  // The quiet end.
  connect(plan.end).on('error', () => undefined)
  expect(await ended).toBe(0)
  expect(readFileSync(log, 'utf8')).toMatch(/quiet end\n$/)
  await expect.poll(() => lives('screen')).toBe(false)
})

test('NEW LW-s-22: a line that is opened right after the last one was closed is taken, and a third is not', async () => {
  const { plan, ready, child } = await desk()
  await ready()
  let last = line(plan.control)
  last.say('first')
  await expect.poll(() => last.got).toEqual(['echo first'])
  for (const word of ['one', 'two', 'three']) {
    // Held for a moment, the program finds the end of one and the start of the next together, as on a busy computer.
    child.kill('SIGSTOP')
    last.socket.destroy()
    last = line(plan.control)
    last.say(word)
    await once(last.socket, 'connect')
    child.kill('SIGCONT')
    await expect.poll(() => last.got).toEqual([`echo ${word}`])
  }
  const [waits, third] = [line(plan.control), line(plan.control)]
  waits.say('waits')
  await closed(third.socket)
  last.socket.destroy()
  await expect.poll(() => waits.got).toEqual(['echo waits'])
})

test.each([
  ['the screen', 11, 'screen'],
  ['the browser', 12, 'browser'],
])('when %s ends, all of it ends, and the code says which', async (_what, code, name) => {
  const { ready, ended, pid, lives, said } = await desk()
  await ready()
  process.kill(pid(name), 'SIGKILL')
  expect(await ended).toBe(code)
  await expect.poll(() => [lives('screen'), lives('browser')]).toEqual([false, false])
  expect(said()).toEqual({ out: 'ready\n', err: '' })
})

test('a program that isn’t there or can’t start, a plan that isn’t one, a socket that can’t be made', async () => {
  const missing = { file: '/usr/bin/made-up', args: [], makes: ['/made/up'] }
  const complains = { file: '/bin/sh', args: ['-c', 'echo no graphics >&2; exit 5'] }
  const cases = await Promise.all([
    desk((plan) => void (plan.screen = missing)),
    desk((plan) => void (plan.browser = missing)),
    desk((plan) => void (plan.browser = complains)),
    desk((plan) => void (plan.control = '/made/up/control.sock')),
    desk((plan) => void delete plan.screen),
  ])
  expect(await Promise.all(cases.map((one) => one.ended))).toEqual([11, 12, 12, 13, 10])
  // Why it didn't start is told, as long as no page was open.
  expect(cases[2]!.said().err).toBe('no graphics\n')
  for (const one of cases) expect(one.said().out).toBe('')
})

test('what a page asks of the box’s own port arrives at Score’s proxy, both ways, to the last byte', async () => {
  const { plan, ready } = await desk()
  await ready()
  // No proxy yet: the connection ends, and nothing else does.
  const early = connect(plan.proxy.port, '127.0.0.1')
  early.on('error', () => undefined)
  await closed(early)
  const heard: Buffer[] = []
  const proxy = createServer({ allowHalfOpen: true }, (socket) => {
    socket.on('data', (piece: Buffer) => heard.push(piece))
    socket.on('end', () => socket.end(Buffer.alloc(3_000_000, 'b')))
  }).listen(plan.proxy.socket)
  open.push({ kill: () => proxy.close() })
  await once(proxy, 'listening')
  const page = connect({ port: plan.proxy.port, host: '127.0.0.1', allowHalfOpen: true })
  let back = 0
  page.on('data', (piece: Buffer) => (back += piece.length))
  page.end(Buffer.alloc(2_000_000, 'a'))
  await once(page, 'end')
  expect(back).toBe(3_000_000)
  expect(Buffer.concat(heard).length).toBe(2_000_000)
})

test('100 MB each way through the control line, and a reader that stops, don’t fill the memory', async () => {
  const { plan, ready, child } = await desk()
  await ready()
  const memory = () =>
    Number(/VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))![1]) / 1024
  const size = 100 * 1024 * 1024
  const { socket } = line(plan.control)
  socket.removeAllListeners('data')
  socket.pause()
  const before = memory()
  const asked = `flood ${size}\0`
  socket.write(asked)
  // Long enough for all of it to arrive here, if it were taken.
  await new Promise((resolve) => setTimeout(resolve, 1500))
  const waiting = memory()
  expect(waiting - before).toBeLessThan(30)
  let got = 0
  let most = waiting
  socket.on('data', (piece: Buffer) => {
    got += piece.length
    if (got % 50 === 0) most = Math.max(most, memory())
  })
  socket.resume()
  await expect.poll(() => got).toBe(size)
  most = Math.max(most, memory())

  const piece = Buffer.alloc(1024 * 1024, 'y')
  for (let n = 0; n < 100; n += 1) {
    if (!socket.write(piece)) await once(socket, 'drain')
    if (n % 20 === 0) most = Math.max(most, memory())
  }
  const back: Buffer[] = []
  socket.removeAllListeners('data')
  socket.on('data', (some: Buffer) => back.push(some))
  socket.write('\0taken\0')
  await expect
    .poll(() => Buffer.concat(back).toString('latin1'))
    .toContain(String(HELLO.length + asked.length + size + '\0taken\0'.length))
  console.info(
    `desk.mjs in MB: ${[before, waiting, most].map(Math.round).join(', ')} (before, while the reader waits, at most)`,
  )
  expect(most - before).toBeLessThan(70)
}, 60_000)
