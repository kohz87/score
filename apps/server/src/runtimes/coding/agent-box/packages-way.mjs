// Inside the box, once the door for packages is open (decision 266): joins 127.0.0.1 to Score's socket and starts the command. It is no
// wall: those are bwrap's, and the door is on Score's side. Usage: node packages-way.mjs <socket> <port> <program> [arguments …]
import { spawn } from 'node:child_process'
import { constants } from 'node:os'
import { connect, createServer } from 'node:net'

const [socket, port, program, ...args] = process.argv.slice(2)
const way = createServer({ allowHalfOpen: true }, (inside) => {
  const outside = connect({ path: socket, allowHalfOpen: true })
  for (const [one, other] of [
    [inside, outside],
    [outside, inside],
  ]) {
    one.pipe(other)
    one.on('error', () => other.destroy())
    one.on('close', () => other.destroySoon())
  }
})
const start = () => {
  const child = spawn(program, args, { stdio: 'inherit' })
  child.on('error', () => process.exit(125))
  child.on('exit', (code, signal) =>
    process.exit(code ?? 128 + (signal ? constants.signals[signal] : 0)),
  )
}
// Without it the command only finds no network.
way.on('error', start)
way.listen(Number(port), '127.0.0.1', start)
