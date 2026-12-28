import fc from 'fast-check'
import { rmSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { join } from 'node:path'
import { duplexPair, type Duplex } from 'node:stream'
import { expect, test } from 'vitest'
import { createAppWays } from '../../src/desks/app-ways.ts'
import { listenForApp } from '../../src/work-apps/lines.ts'
import { shortFolder } from './made-up.ts'
import { connectTo, get, proxyWith, statusOf, until } from './proxy/proxy-helpers.ts'

// LW-s3: the desk of a coding agent reaches the one app it was lent and nothing else, whoever drives it (decision 248).

const SITE = 'http://localhost:3000'
function world() {
  const reached: Duplex[] = []
  const ways = createAppWays((desk) => desk === 'builder')
  const lend = () =>
    ways.lend('builder', {
      site: SITE,
      connect() {
        const [near, far] = duplexPair()
        reached.push(far)
        far.once('data', () => far.end('HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello'))
        return Promise.resolve(near)
      },
    })
  return { ways, lend, reached }
}

test('any address but the app’s own is refused, and nothing on any network is asked', async () => {
  const { ways, lend, reached } = world()
  lend()
  const w = await proxyWith({ apps: ways })
  const host = fc.constantFrom('localhost', 'LOCALHOST', '127.0.0.1', '[::1]', 'example.com', '10.0.0.1', 'app.localhost', 'localhost.example', '169.254.169.254') // prettier-ignore
  const port = fc.constantFrom(3000, 80, 443, 3001, 8080, 22)
  let own = 0
  await fc.assert(
    fc.asyncProperty(host, port, fc.boolean(), async (host, port, tunnel) => {
      const before = reached.length
      const to = `${host}:${port}`
      if (host.toLowerCase() === 'localhost' && port === 3000) {
        own += 1
        const { near, got } = w.dial()
        near.write(tunnel ? `${connectTo(to)}${get('/')}` : get(`http://${to}/`))
        await until(() => got().includes('hello'))
        near.destroy()
      } else {
        const answer = await w.say(tunnel ? connectTo(to) : get(`http://${to}/`))
        expect([to, reached.length, statusOf(answer) >= 400]).toEqual([to, before, true])
      }
      expect(w.fake.sockets).toEqual([])
    }),
    { numRuns: 150 },
  )
  expect(own).toBeGreaterThan(0)
  expect(reached.length).toBeGreaterThan(0)
})

test('without an app such a desk reaches nothing, and never the web instead', async () => {
  const { ways, lend, reached } = world()
  const w = await proxyWith({ apps: ways })
  expect(statusOf(await w.say(get('http://example.com/')))).toBeGreaterThanOrEqual(400)
  lend()
  expect(await w.say(get(`${SITE}/`))).toContain('hello')
  ways.lend('builder', null)
  for (const url of [`${SITE}/`, 'http://example.com/'])
    expect(statusOf(await w.say(get(url)))).toBeGreaterThanOrEqual(400)
  expect([reached.length, w.fake.sockets.length]).toEqual([1, 0])
  expect([ways.isFor('builder'), ways.isFor('another')]).toEqual([true, false])
})

test('LW-screen: a line that waited for the browser passes the app’s answer on', async () => {
  const folder = shortFolder()
  const lines = await listenForApp(join(folder, 'app.sock'))
  const app: Socket = connect(join(folder, 'app.sock'))
  app.once('data', () => app.end('HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello'))
  const ways = createAppWays(() => true)
  ways.lend('builder', { site: SITE, connect: () => lines.take() })
  const w = await proxyWith({ apps: ways })
  expect(await w.say(get(`${SITE}/`))).toContain('hello')
  await lines.close()
  rmSync(folder, { recursive: true })
})
