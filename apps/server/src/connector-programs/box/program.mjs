// The first program inside the box of a connector (RT.R3-11), run by Node with one argument: the plan `box-start.ts` wrote.
// It reads the person's values from its input, where nobody else on this computer can see them, joins 127.0.0.1 to Score's
// web proxy when the plan has one, and starts the connector's own program with the rest of its input and its output. It ends
// with it. It is no wall: the walls are bwrap's, and the proxy is on Score's side.
import { spawn } from 'node:child_process'
import { readSync, writeSync } from 'node:fs'
import { connect, createServer } from 'node:net'

const NO_PLAN = 120
const NO_WAY = 121
const NO_START = 122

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
// Its length in eight digits, then the values: not a byte of the program's own input is taken.
const values = JSON.parse(readExactly(Number(readExactly(8))))

if (plan.proxy) {
  const way = createServer({ allowHalfOpen: true }, (inside) => {
    const outside = connect({ path: plan.proxy.socket, allowHalfOpen: true })
    for (const [one, other] of [
      [inside, outside],
      [outside, inside],
    ]) {
      one.pipe(other)
      one.on('error', () => other.destroy())
      one.on('close', () => other.destroySoon())
    }
  })
  way.on('error', () => process.exit(NO_WAY))
  await new Promise((resolve) => way.listen(plan.proxy.port, '127.0.0.1', resolve))
}

const child = spawn(plan.file, plan.args, {
  cwd: plan.cwd,
  env: {
    ...values,
    ...plan.env,
    // Else every Node in the box also looks for modules in HOME (`~/.node_modules`), where an earlier version may have
    // left some.
    NODE_OPTIONS: [values.NODE_OPTIONS, '--no-global-search-paths'].filter(Boolean).join(' '),
  },
  stdio: 'inherit',
})
child.on('error', (error) => {
  writeSync(2, `Score couldn’t start it: ${error.code ?? 'unknown'}\n`)
  process.exit(NO_START)
})
child.on('exit', (code) => process.exit(code ?? 1))
