// The flood of `flood.test.ts`, in a process of its own: `node flood-program.ts <port> <ms> <kind>`. Only ever 127.0.0.1.
import { connect as connectTcp } from 'node:net'
import { connect, type ConnectionOptions } from 'node:tls'
import { hostileChain, type Kind } from './hostile-chains.ts'

const [port, ms, kind] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]]
let tries = 0
/** Each kind as long as fits through, and far too long. A small first message leaves the most room. */
const chains = (
  kind === 'chains'
    ? ([['sect571r1', 3], ['sect571r1', 95], ['P-521', 3], ['P-521', 95], ['brainpoolP512r1', 4], ['RSA 4096', 1], ['RSA 8192', 20]] as [Kind, number][])
    : []
).map(([name, links]): ConnectionOptions => {
  const { cert, key } = hostileChain(name, links)
  return { cert, key, ecdhCurve: 'X25519', ciphers: 'DEFAULT:@SECLEVEL=0' }
}) // prettier-ignore
/** The head of a record of 16 KB that never gets its end within the limit, and 64 KB; every other one stops at the limit and stays. */
const early = Buffer.concat([Buffer.from('160301400001003ffc0303', 'hex'), Buffer.alloc(65_536)])
const until = Date.now() + ms
const again = () => {
  if (Date.now() >= until) return
  const own = chains[tries % (chains.length || 1)]
  tries += 1
  const at = { host: '127.0.0.1', port }
  const socket =
    kind === 'noise' || kind === 'silent'
      ? connectTcp(at)
      : connect({ ...at, ...own, rejectUnauthorized: false })
  if (kind === 'noise') socket.write(Buffer.alloc(300, 0x16))
  if (kind === 'silent') socket.write(tries % 2 ? early : early.subarray(0, 4096))
  socket.on('error', () => undefined)
  socket.on('close', () => setImmediate(again))
}
for (let n = 0; n < 60; n++) again()
setTimeout(() => {
  process.stdout.write(String(tries))
  process.exit(0)
}, ms + 100)
