// The first program inside the box of an app that agents work on (decision 250), run by Node with one argument: the plan that
// `box.ts` wrote. It reads the person's values from its input, starts the database (`database.mjs`), runs what comes before the app
// one after the other, starts the app, and keeps lines open to Score's socket: at the first word on one it joins it to the app's port. So the app is reached without an address on any network, and nothing in
// the box can choose where a line of Score's leads. It is no wall: the walls are bwrap's.
import { spawn } from 'node:child_process'
import { mkdirSync, readSync, writeSync } from 'node:fs'
import { connect } from 'node:net'
import { DataBroken, startDatabase } from './database.mjs'

const NO_PLAN = 120
const NO_START = 122
/** As in `box.ts`. */
const NOT_PREPARED = 123
const DATABASE_ENDED = 124
const DATA_BROKEN = 125
/** Lines that wait for a word. Score takes no more. */
const SPARE = 16
const AGAIN_MS = 200
const LAST_LOOK_MS = 500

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

mkdirSync(plan.env.HOME, { recursive: true })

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

let leaves = false
/** After a fault a moment later: Score reads in the kernel's folder of this box whether memory ran out, and the folder goes with it. */
function leave(code) {
  if (leaves) return
  leaves = true
  setTimeout(() => process.exit(code), code === 0 ? 0 : LAST_LOOK_MS)
}
/** Never comes back: nothing after it may run. */
function fault(words, code) {
  if (!leaves) writeSync(2, `${words}\n`)
  leave(code)
  return new Promise(() => {})
}
const begin = ({ file, args }) =>
  spawn(file, args, {
    cwd: plan.cwd,
    env: { ...values, ...plan.env },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
const begun = Date.now()
/** One command before the app, to its end. */
const prepare = (one) =>
  new Promise((resolve) => {
    const child = begin(one)
    const late = setTimeout(
      () => fault(`“${one.text}” took more than ${plan.prepareMs / 60_000} minutes.`, NOT_PREPARED),
      plan.prepareMs,
    )
    child.on('error', (error) => fault(`“${one.text}” couldn’t start: ${error.code}`, NOT_PREPARED))
    child.on('exit', (code) => {
      clearTimeout(late)
      if (code === 0) resolve()
      else fault(`“${one.text}” ended with ${code ?? 'a signal'}.${oldData}`, NOT_PREPARED)
    })
  })

const database =
  plan.database &&
  (await startDatabase(plan.database, values[plan.database.variable]).catch((error) =>
    fault(error.message, error instanceof DataBroken ? DATA_BROKEN : NOT_PREPARED),
  ))
/** Until the app itself is started: what ends an old database before that is in its data. */
let before = true
database?.child.on('exit', () =>
  fault('PostgreSQL has ended.', before && !database.isNew ? DATA_BROKEN : DATABASE_ENDED),
)
const oldData =
  database && !database.isNew
    ? ' It ran on the data of an earlier start; “new_data” of “open” begins with none.'
    : ''
if (database) writeSync(1, `PostgreSQL is up after ${Date.now() - begun} ms\n`)
for (const one of plan.prepare) if (!one.onlyNew || database?.isNew) await prepare(one)
// Its database ended a moment ago: it isn't filled, and no app starts.
if (leaves) await new Promise(() => {})
database?.filled()
before = false

// Only now: with the first line Score knows that the app itself is starting.
fill()
const child = begin(plan)
child.on('error', (error) => fault(`Score couldn’t start it: ${error.code ?? 'unknown'}`, NO_START))
child.on('exit', (code) => leave(code ?? 1))
