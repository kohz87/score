import { expect, test } from 'vitest'
import {
  createSeenHosts,
  MAX_HOSTS,
  MAX_LINES_AN_HOUR,
} from '../../../src/desks/proxy/seen-hosts.ts'
import { page } from '../../net/pinned-helpers.ts'
import { get, proxyWith, until } from './proxy-helpers.ts'

const HOUR = 3_600_000
function seen() {
  const lines: string[] = []
  const clock = { at: 1000 * HOUR }
  const hosts = createSeenHosts({ now: () => clock.at, log: (line) => lines.push(line) })
  const reach = (host: string, desk = 'builder') => hosts.note({ desk, host, kind: 'reached' })
  return { hosts, lines, clock, reach }
}
// Made up here, in the shape of a real one.
const KEY = `sk-${'a1b2c3d4e5'.repeat(4)}`

test('no path, no query, no header and no key in a name is kept or logged', async () => {
  const { hosts, lines } = seen()
  const { proxy, say, events } = await proxyWith({ answer: page(`body-${KEY}`) })
  proxy.onHost(hosts.note)
  await say(
    get(`http://pages.example/path-${KEY}?query=${KEY}`, `Cookie: ${KEY}\r\nX-${KEY}: 1\r\n`),
  )
  await say(get(`http://${KEY}.pages.example/`))
  await until(() => events.length === 4)
  const kept = JSON.stringify([hosts.list('builder'), lines])
  expect(kept).toContain('pages.example')
  expect(kept).not.toContain('a1b2c3')
  expect(kept).not.toMatch(/path|query|cookie|body/i)
  expect(hosts.list('builder').map((one) => Object.keys(one).sort().join())).toEqual([
    'bytes,host,lastAt,times',
    'bytes,host,lastAt,times',
  ])
})

test('it counts times and bytes for each desk, the last one reached first', () => {
  const { hosts, reach, clock } = seen()
  reach('a.example')
  reach('b.example')
  clock.at += 5
  reach('a.example')
  reach('a.example', 'reviewer')
  hosts.note({ desk: 'builder', host: 'a.example', kind: 'ended', bytes: 7 })
  hosts.note({ desk: 'builder', host: 'a.example', kind: 'ended', bytes: 5 })
  expect(hosts.list('builder')).toEqual([
    { host: 'a.example', times: 2, bytes: 12, lastAt: 1000 * HOUR + 5 },
    { host: 'b.example', times: 1, bytes: 0, lastAt: 1000 * HOUR },
  ])
  hosts.forget('builder')
  hosts.note({ desk: 'builder', host: 'a.example', kind: 'ended', bytes: 5 })
  expect(hosts.list('builder')).toEqual([])
  expect(hosts.list('reviewer')).toHaveLength(1)
})

test('one line a host and hour, and a page that makes up names fills neither the log nor the memory', () => {
  const { hosts, reach, clock, lines } = seen()
  reach('a.example')
  reach('a.example')
  clock.at += HOUR
  reach('a.example')
  expect(lines).toEqual(Array(2).fill('The screen of builder reached a.example'))
  lines.length = 0
  clock.at += HOUR
  for (let i = 0; i < 5000; i += 1) reach(`n${i}.example`)
  expect(lines).toHaveLength(MAX_LINES_AN_HOUR + 1)
  expect(lines.at(-1)).toContain('more hosts')
  expect(hosts.list('builder')).toHaveLength(MAX_HOSTS)
  expect(hosts.list('builder')[0]!.host).toBe('n4999.example')
})
