// The first program inside the box of an app that agents work on (decision 249), run by Node with one argument: the plan that
// `box.ts` wrote. It reads the person's values from its input, starts the app, and keeps lines open to Score's socket: at the
// first word on one it joins it to the app's own port. So the app is reached without an address on any network, and nothing in
// the box can choose where a line of Score's leads. It is no wall: the walls are bwrap's.
import { spawn } from 'node:child_process'
import { readSync, writeSync } from 'node:fs'
import { connect } from 'node:net'

const NO_PLAN = 120
const NO_START = 122
/** Lines that wait for a word. Score takes no more. */
const SPARE = 16
const AGAIN_MS = 200

function readExactly(size) {
  const bytes = Buffer.alloc(size)
  for (let at = 0; at < size;) {
    let read
    try {
      read = readSync(0, bytes, at, size - at, null)
    } catch (error) {
      if (error.code !== 'EAGAIN') throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2)
      continue
    }
    if (read === 0) process.exit(NO_PLAN)
    at += read
  }
  return bytes.toString('utf8')
}

const plan = JSON.parse(process.argv[2])
const values = JSON.parse(readExactly(Number(readExactly(8))))

function join(one, other) {
  for (const [from, to] of [
    [one, other],
    [other, one],
  ]) {
    from.pipe(to)
    from.on('error', () => to.destroy())
    from.on('close', () => to.destroySoon())
  }
}
/** An app listens on one of the two. */
function reach(line, first, hosts) {
  const [host, ...rest] = hosts
  const app = connect({ host, port: plan.port, allowHalfOpen: true })
  const refused = () => (rest.length > 0 ? reach(line, first, rest) : line.destroy())
  app.once('error', refused)
  app.once('connect', () => {
    app.off('error', refused)
    app.write(first)
    join(line, app)
  })
}
let spare = 0
function open() {
  spare += 1
  const line = connect({ path: plan.socket, allowHalfOpen: true })
  let used = false
  const done = () => {
    if (used) return
    used = true
    spare -= 1
    setTimeout(fill, AGAIN_MS)
  }
  line.on('error', () => line.destroy())
  line.once('close', done)
  line.once('data', (first) => {
    line.pause()
    used = true
    spare -= 1
    open()
    reach(line, first, ['127.0.0.1', '::1'])
  })
}
function fill() {
  while (spare < SPARE) open()
}
fill()

const child = spawn(plan.file, plan.args, {
  cwd: plan.cwd,
  env: { ...values, ...plan.env },
  stdio: ['ignore', 'inherit', 'inherit'],
})
child.on('error', (error) => {
  writeSync(2, `Score couldn’t start it: ${error.code ?? 'unknown'}\n`)
  process.exit(NO_START)
})
child.on('exit', (code) => process.exit(code ?? 1))
