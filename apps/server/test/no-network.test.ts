import { lookup } from 'node:dns'
import { lookup as lookupAll, resolve4 } from 'node:dns/promises'
import { request } from 'node:http'
import { connect, createServer, type AddressInfo } from 'node:net'
import { connect as connectTls } from 'node:tls'
import { expect, test } from 'vitest'
import { NODE_DEPS } from '../src/net/pinned-deps.ts'
import { loopbackFetch } from './helpers/loopback-fetch.ts'

test('the global fetch throws in every server test, and loopbackFetch leaves this machine for nobody (13 #23)', async () => {
  expect(() => fetch('http://127.0.0.1:1/')).toThrow('A test called the global fetch')
  await expect(loopbackFetch('https://api.example/')).rejects.toThrow('on this machine only')
})

test('no server test looks a name up or connects outside this machine, by any way in (13 #23)', async () => {
  const connecting = 'opened a connection outside this machine'
  const looking = 'looked up a name outside this machine'
  // Reserved for documentation: nobody answers there even if the guard were gone.
  const host = '192.0.2.1'
  expect(() => connect(80, host)).toThrow(connecting)
  expect(() => connect({ host, port: 80 })).toThrow(connecting)
  expect(() => connectTls({ host, port: 443 })).toThrow(connecting)
  expect(() => request({ host, port: 80 })).toThrow(connecting)
  expect(() => connect({ host: 'name.example', port: 80 })).toThrow(connecting)
  expect(() => lookup('name.example', () => {})).toThrow(looking)
  expect(() => lookupAll('name.example')).toThrow(looking)
  expect(() => resolve4('name.example')).toThrow(looking)
  const signal = new AbortController().signal
  await expect(NODE_DEPS.connect({ address: host, port: 80 }, signal)).rejects.toThrow(connecting)
  await expect((async () => NODE_DEPS.lookup('name.example'))()).rejects.toThrow(looking)
})

test('a server that a test started itself can still be reached', async () => {
  const server = createServer((socket) => socket.end()).listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  const { port } = server.address() as AddressInfo
  for (const host of ['127.0.0.1', 'localhost'])
    await new Promise((resolve, reject) =>
      connect({ host, port }).once('connect', resolve).once('error', reject).resume(),
    )
  server.close()
})
