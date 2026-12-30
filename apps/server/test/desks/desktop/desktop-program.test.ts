import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, expect, test } from 'vitest'
import { DESK_PROGRAM } from '../../../src/desks/box/desktop.ts'
import { createDriverLine } from '../../../src/desks/desktop/driver-line.ts'
import { programs } from '../made-up.ts'

// desk.mjs with the plan of a desktop, started by plain Node with made-up programs. No screen, no driver, no box.

/** Says that it began, makes its files, and stays. */
const PART = `
const fs = require('node:fs'), net = require('node:net')
const [log, name, ...makes] = process.argv.slice(2)
fs.appendFileSync(log, name + ' ' + (process.env.DISPLAY ?? '-') + '\\n')
fs.writeFileSync(log + '.' + name, String(process.pid))
setTimeout(() => { for (const path of makes) net.createServer().listen(path) }, 30)
setInterval(() => undefined, 1000)
`
/** Answers each line that has an id, and writes down what it was started with. */
const DRIVER = `
const fs = require('node:fs')
const [log, bus] = process.argv.slice(2)
const policy = fs.readFileSync(process.env.POLICY, 'utf8')
fs.appendFileSync(log, ['driver', process.env.DISPLAY, process.env.DBUS_SESSION_BUS_ADDRESS, fs.existsSync(bus), policy].join(' ') + '\\n')
fs.writeFileSync(log + '.driver', String(process.pid))
let text = ''
process.stdin.on('data', (piece) => {
  const lines = (text + piece).split('\\n')
  text = lines.pop()
  for (const line of lines) {
    let message
    try { message = JSON.parse(line) } catch { fs.appendFileSync(log, 'half\\n'); continue }
    fs.appendFileSync(log, message.method + '\\n')
    if (message.id === undefined) continue
    const result = { content: [{ type: 'text', text: 'did it' }] }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\\n')
  }
})
`
const HELLO = '{"jsonrpc":"2.0","id":0,"method":"initialize"}\n'
const THANKS = '{"jsonrpc":"2.0","method":"notifications/initialized"}\n'
const PARTS = ['screen', 'bus', 'windows', 'driver'] as const

const open: (() => void)[] = []
afterEach(() => open.splice(0).forEach((kill) => kill()))

function desktop(change: (plan: Record<string, unknown>) => void = () => undefined, bus?: string) {
  const folder = programs({ 'part.cjs': PART, 'driver.cjs': DRIVER })
  const at = (name: string) => join(folder, name)
  const log = at('log')
  const [rfb, busFile] = [at('box/rfb.sock'), at('bus')]
  const part = (name: string, ...makes: string[]) => ({
    ...{ file: process.execPath, args: [at('part.cjs'), log, name, ...makes], makes },
  })
  const plan = {
    ...{ home: at('home'), display: ':1', displays: at('displays') },
    files: [{ path: at('policy'), text: 'only these' }],
    screen: part('screen', rfb),
    env: { DBUS_SESSION_BUS_ADDRESS: 'made-up-bus' },
    bus: part('bus', busFile),
    windows: part('windows'),
    driver: {
      ...{ file: process.execPath, args: [at('driver.cjs'), log, busFile] },
      env: { POLICY: at('policy') },
    },
    ...{ hello: HELLO, thanks: THANKS, proxy: { port: 0, socket: at('box/proxy.sock') } },
    ...{ control: at('box/control.sock'), end: at('box/end.sock') },
  }
  change(plan)
  const env: NodeJS.ProcessEnv = { ...process.env, DISPLAY: '', DBUS_SESSION_BUS_ADDRESS: bus }
  if (bus === undefined) delete env.DBUS_SESSION_BUS_ADDRESS
  const child = spawn(process.execPath, [DESK_PROGRAM, JSON.stringify(plan)], {
    stdio: 'pipe',
    env,
  })
  const pid = (name: string) => Number(readFileSync(`${log}.${name}`, 'utf8'))
  open.push(() => {
    child.kill('SIGKILL')
    for (const name of PARTS)
      try {
        process.kill(pid(name), 'SIGKILL')
      } catch {
        // It never began, or is gone, as it should be.
      }
  })
  let out = ''
  child.stdout.on('data', (piece: Buffer) => (out += piece.toString()))
  const ended = once(child, 'close').then(([code]) => code as number)
  const ready = async () => {
    await expect.poll(() => out, { interval: 5 }).toBe('ready\n')
    await expect.poll(() => existsSync(log + '.windows'), { interval: 5 }).toBe(true)
  }
  const said = () => (existsSync(log) ? readFileSync(log, 'utf8') : '').split('\n').filter(Boolean)
  const lives = () => PARTS.filter((name) => existsSync(`/proc/${pid(name)}/fd`))
  return { plan, at, pid, ended, ready, said, lives, out: () => out }
}

test('screen and bus before the driver; it is greeted once, with its policy in place, and its line is for one client', async () => {
  const { plan, ready, said, ended, lives, at } = desktop()
  await ready()
  const lines = said().filter((line) => !line.startsWith('windows'))
  expect(lines.slice(0, 4)).toEqual([
    'screen ',
    'bus :1',
    'driver :1 made-up-bus true only these',
    'initialize',
  ])
  expect(said()).toContain('windows :1')
  await expect.poll(() => said()).toContain('notifications/initialized')
  for (const path of [plan.control, plan.end, at('policy')])
    expect(statSync(path).mode & 0o777).toBe(0o600)

  const { signal } = new AbortController()
  for (let n = 0; n < 2; n += 1) {
    const line = createDriverLine(connect(plan.control))
    expect((await line.call('click', {}, signal)).text).toBe('did it')
    // A second client is sent away, and harms nobody.
    await once(connect(plan.control), 'close')
    expect((await line.call('click', {}, signal)).text).toBe('did it')
    line.close()
  }
  // A message that was cut off is ended, and the next client's is whole.
  const cut = connect(plan.control)
  cut.write('{"jsonrpc":"2.0","id":7,"meth')
  await wait(100)
  cut.destroy()
  const line = createDriverLine(connect(plan.control))
  expect((await line.call('click', {}, signal)).text).toBe('did it')
  expect(said()).toContain('half')
  expect(said().filter((one) => one === 'initialize')).toHaveLength(1)

  connect(plan.end).on('error', () => undefined)
  expect(await ended).toBe(0)
  await expect.poll(lives).toEqual([])
})

test.each([
  ['screen', 11],
  ['driver', 12],
  ['bus', 14],
  ['windows', 15],
] as const)(
  'LD-5: when the part “%s” ends, all of it ends, and the code says which',
  async (name, code) => {
    const { ready, ended, pid, lives, out } = desktop()
    await ready()
    process.kill(pid(name), 'SIGKILL')
    expect(await ended).toBe(code)
    await expect.poll(lives).toEqual([])
    expect(out()).toBe('ready\n')
  },
)

test('LD-6: without the box’s own bus, or without a part of the plan, nothing at all is started', async () => {
  const cases = [
    desktop((plan) => void delete plan.env),
    desktop((plan) => void (plan.env = { DBUS_SESSION_BUS_ADDRESS: '' })),
    // What a program outside a box finds.
    desktop(undefined, 'unix:path=/run/user/1000/bus'),
    desktop((plan) => void delete plan.bus),
    desktop((plan) => void delete plan.windows),
  ]
  expect(await Promise.all(cases.map((one) => one.ended))).toEqual([10, 10, 10, 10, 10])
  for (const one of cases) expect(one.said()).toEqual([])
})

test('a part that isn’t there is told by its code', async () => {
  const missing = { file: '/usr/bin/made-up', args: [], makes: ['/made/up'] }
  const cases = [
    desktop((plan) => void (plan.bus = missing)),
    desktop((plan) => void (plan.windows = missing)),
    desktop((plan) => void (plan.driver = missing)),
  ]
  expect(await Promise.all(cases.map((one) => one.ended))).toEqual([14, 15, 12])
})
