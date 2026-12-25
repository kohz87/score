import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { promisify } from 'node:util'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { expect, test } from 'vitest'
import { newIdentity } from '../../src/phone/certificate.ts'
import { DOOR_LIMITS } from '../../src/phone/gate.ts'
import { openLinking } from '../../src/phone/linking.ts'
import { MadeUpPhone, over, portOf } from './made-up-phone.ts'
import { madeUpDoor } from './listener-helpers.ts'

const run = promisify(execFile)
const flood = async (port: number, kind: string) =>
  Number((await run(process.execPath, [join(import.meta.dirname, 'flood-program.ts'), String(port), '3000', kind])).stdout) // prettier-ignore

test.each(['tls', 'noise'])(
  'under a flood of bad handshakes (%s) Score goes on and a linked phone gets its answers',
  async (kind) => {
    // prettier-ignore
    const phone = new MadeUpPhone()
    const door = await madeUpDoor([phone])
    const first = await phone.connect(door.port, door.key)
    await over(first, 'GET', '/first')
    const delay = monitorEventLoopDelay({ resolution: 5 })
    delay.enable()
    const from = process.cpuUsage()
    const flooding = flood(door.port, kind)
    const waits: number[] = []
    let done = false
    void flooding.finally(() => (done = true))
    while (!done) {
      // A new connection each time: the phone's address is the flood's too, which is the worst case.
      const at = performance.now()
      const answer = await over(first, 'GET', '/again')
      expect(answer.status).toBe(200)
      waits.push(performance.now() - at)
      await new Promise((next) => setTimeout(next, 50))
    }
    const tries = await flooding
    delay.disable()
    const { user, system } = process.cpuUsage(from)
    const [p50, p99] = [delay.percentile(50) / 1e6, delay.percentile(99) / 1e6]
    // The numbers for the report.
    console.log(`${kind}: ${tries} tries, loop p50 ${p50.toFixed(1)} ms p99 ${p99.toFixed(1)} ms max ${(delay.max / 1e6).toFixed(1)} ms, cpu ${((user + system) / 1000).toFixed(0)} ms, slowest answer ${Math.max(...waits).toFixed(0)} ms`) // prettier-ignore
    expect(tries).toBeGreaterThan(200)
    expect(door.strangers()).toBeGreaterThan(100)
    // Generous, for the machine is shared; alone it is a few milliseconds.
    expect(p99).toBeLessThan(100)
    expect(Math.max(...waits)).toBeLessThan(1500)
  },
)

/**
 * The longest round of the event loop, in milliseconds of this thread's own computing: another program that takes the processor away
 * doesn't count, so the bound holds on a busy computer too.
 */
function watchRounds() {
  let [isOn, longest] = [true, 0]
  let last = process.threadCpuUsage()
  const round = () => {
    const now = process.threadCpuUsage()
    longest = Math.max(longest, (now.user - last.user + now.system - last.system) / 1000)
    last = now
    if (isOn) setImmediate(round)
  }
  setImmediate(round)
  return () => {
    isOn = false
    return longest
  }
}
/** The worst that one connection may cost, and never two of them in one round. */
const LONGEST_MS = 50

test('certificates that are slow to check, from many addresses, never hold up Score for long, and a linked phone goes on', async () => {
  const phone = new MadeUpPhone()
  // One address here stands for many: only what counts for all of them together is left.
  const limits = { ...DOOR_LIMITS, underKnown: 20, burstKnown: 1e6, perMinuteKnown: 1e9 }
  const door = await madeUpDoor([phone], { limits })
  const socket = await phone.connect(door.port, door.key)
  const longest = watchRounds()
  const flooding = flood(door.port, 'chains')
  const waits: number[] = []
  let done = false
  void flooding.finally(() => (done = true))
  while (!done) {
    const at = performance.now()
    expect((await over(socket, 'GET', '/again')).status).toBe(200)
    waits.push(performance.now() - at)
    await new Promise((next) => setTimeout(next, 50))
  }
  const ms = longest()
  console.log(`chains at the door: ${await flooding} tries, longest round ${ms.toFixed(1)} ms, slowest answer ${Math.max(...waits).toFixed(0)} ms, ${door.strangers()} turned away`) // prettier-ignore
  expect(door.strangers()).toBeGreaterThan(100)
  expect(ms).toBeLessThan(LONGEST_MS)
}, 90_000)

test('the same at the listener for linking', async () => {
  const session = await openLinking({
    ...{ owner: 'page', host: '127.0.0.1', identity: newIdentity(), clock: Date.now },
    at: { home: ['127.0.0.1'], door: { home: ['127.0.0.1:1'], outside: null } },
    onOver: () => undefined,
  })
  const flooding = flood(portOf(session.code.link[0]!), 'chains')
  const longest = watchRounds()
  const tries = await flooding
  const ms = longest()
  console.log(`chains at linking: ${tries} tries, longest round ${ms.toFixed(1)} ms`)
  expect(tries).toBeGreaterThan(10)
  expect(ms).toBeLessThan(LONGEST_MS)
  await session.close()
}, 90_000)

test('silent connections that send 64 KB each take no more memory than all handshakes at once may hold', async () => {
  setFlagsFromString('--expose-gc')
  const collect = runInNewContext('gc') as () => void
  const held = () => {
    collect()
    return process.memoryUsage().arrayBuffers / 1024 / 1024
  }
  // As many tries as they like; how many handshakes are under way at once stays as it is.
  const often = { burst: 1e6, perSecond: 1e6, burstEach: 1e6, perMinuteEach: 1e9, underEach: 32 }
  const door = await madeUpDoor([], { limits: { ...DOOR_LIMITS, ...often } })
  const before = held()
  let most = 0
  let done = false
  const flooding = flood(door.port, 'silent').finally(() => (done = true))
  while (!done) {
    // Twice, the lower one: what was let go a moment ago is still counted until it is swept.
    const once = held()
    await new Promise((next) => setImmediate(next))
    most = Math.max(most, Math.min(once, held()) - before)
    await new Promise((next) => setTimeout(next, 20))
  }
  console.log(`silent with 64 KB: ${await flooding} tries, at most ${most.toFixed(1)} MB held`)
  expect(door.strangers()).toBeGreaterThan(100)
  // 20 strangers at once, each with one read of 64 KB, and those that are just ending.
  expect(most).toBeLessThan(3)
  await expect.poll(() => held() - before).toBeLessThan(0.5)
}, 60_000)
