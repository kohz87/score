import { createServer, connect, type AddressInfo } from 'node:net'
import { existsSync } from 'node:fs'
import type { Duplex } from 'node:stream'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { createPackageDoor } from '../../src/runtimes/coding/agent-box/package-door.ts'
import { person, run, type Person } from './box-helpers.ts'

// The door for packages, from inside the real box. The registry is a made-up one: no test reaches the network.

let me: Person | undefined
afterEach(async () => me?.end())
const ADDRESS = '93.184.216.34'
const tunnel = (host: string) =>
  `node -e "const s=require('net').connect(3128,'127.0.0.1');s.on('error',e=>console.log('none',e.code));` +
  `s.on('data',d=>{const t=String(d);console.log(t.split('\\r')[0].slice(9,12)+t.slice(t.indexOf('from')));if(t.includes('from')||!t.includes(' 200 '))s.end();else s.write('hello')});` +
  `s.write('CONNECT ${host} HTTP/1.1\\r\\nHost: ${host}\\r\\n\\r\\n')"`

test('only after the yes, only to the registry, and shut when the turn is over', async () => {
  const registry = createServer((line) => line.on('data', () => line.end('from the registry')))
  await new Promise<void>((resolve) => registry.listen(0, '127.0.0.1', resolve))
  const { port } = registry.address() as AddressInfo
  const asked: string[] = []
  const door = createPackageDoor({
    ownHosts: [],
    net: {
      ownAddresses: () => [],
      lookup: (name) => (asked.push(name), Promise.resolve([{ address: ADDRESS }])),
      connect: () =>
        new Promise((resolve) => {
          const line = connect(port, '127.0.0.1', () =>
            resolve(
              Object.defineProperty(line, 'remoteAddress', { value: ADDRESS }) as Duplex as never,
            ),
          )
        }),
    },
  })
  let socket = ''
  me = person({
    door: {
      open: (turn, path) => door.open(turn, (socket = path)),
      close: (turn) => door.close(turn),
    },
  })
  // However long the name of the agent is: the path of a socket has a limit.
  const turn = await me.begin(undefined, 'a'.repeat(64))
  expect((await run(turn, tunnel('registry.npmjs.org:443'), me.project)).out).toContain(
    'none ECONNREFUSED',
  )
  await turn.questions.openDoor()
  expect((await run(turn, tunnel('registry.npmjs.org:443'), me.project)).out).toContain(
    'from the registry',
  )
  for (const host of [
    'example.com:443',
    'registry.npmjs.org:80',
    'registry.npmjs.org.example.com:443',
    '127.0.0.1:443',
  ])
    expect((await run(turn, tunnel(host), me.project)).out, host).not.toMatch(/from|^200/)
  await fc.assert(
    fc.asyncProperty(fc.domain(), fc.constantFrom(80, 443, 8443), async (host, at) => {
      const { out } = await run(turn, tunnel(`${host}:${at}`), me!.project)
      expect(out).not.toMatch(/from|^200/)
    }),
    { numRuns: 10 },
  )
  expect(new Set(asked)).toEqual(new Set(['registry.npmjs.org']))
  // The command's own end counts, not that of the way.
  expect((await run(turn, 'exit 7', me.project)).code).toBe(7)
  const other = await me.begin()
  expect((await run(other, tunnel('registry.npmjs.org:443'), me.project)).out).toContain('none')
  await turn.end()
  expect(existsSync(socket)).toBe(false)
  registry.close()
})
