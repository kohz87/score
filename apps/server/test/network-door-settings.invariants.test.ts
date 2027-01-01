import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import type { NetworkInterfaceInfo } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { doorKey, isDoorKey } from '../src/auth/door-passage.ts'
import { SecurityPassword } from '../src/auth/security-password.ts'
import { addressKind, parseAddress } from '../src/net/address.ts'
import { addressesOf } from '../src/network-door/addresses.ts'
import {
  DOOR_PORT,
  hostKind,
  originAt,
  readSettings,
  whyNoDoor,
  whyNoPort,
  writeSettings,
} from '../src/network-door/settings.ts'
import { askedPairingLink, doorHasName } from '../src/start-server-network-door.ts'
import { folder } from './network-door-helpers.ts'

const on = (name: string, ...addresses: string[]) => ({
  [name]: addresses.map(
    (address) => ({ address, internal: address === '127.0.0.1' }) as NetworkInterfaceInfo,
  ),
})
const v4 = fc.ipV4()

test('no wildcard, public, loopback or Tailscale number is ever a home address, whatever is typed', () => {
  fc.assert(
    fc.property(fc.oneof(v4, fc.ipV6(), fc.string()), (text) => {
      const kind = hostKind(text)
      if (kind === null) {
        expect(whyNoDoor(text).length).toBeGreaterThan(10)
        return
      }
      expect(kind).toBe('home')
      expect(addressKind(parseAddress(text)!)).toBe('private')
    }),
    { numRuns: 2_000 },
  )
  for (const host of [
    ...['0.0.0.0', '::', '127.0.0.1', '::1', '8.8.8.8', '2001:4860:4860::8888', '100.101.102.103'],
    ...[
      '169.254.1.1',
      'fe80::1',
      '::ffff:192.168.1.20',
      'fd7a:115c:a1e0::1',
      'FD00::1',
      'fd00:0::1',
    ],
    ...[
      '172.32.0.1',
      '192.168.1',
      '192.168.001.020',
      'score.lan',
      'ts.net',
      'x.ts.net.evil.example',
      '',
    ],
  ])
    expect(hostKind(host), host).toBe(null)
  for (const host of ['10.0.0.5', '172.16.0.1', '172.31.255.1', '192.168.1.20', 'fd00::1'])
    expect(hostKind(host), host).toBe('home')
  expect(hostKind('box.example.ts.net')).toBe('tailscale')
})

test('only an address this computer has is listened on, and for a ts.net name only Tailscale’s own', () => {
  fc.assert(
    fc.property(v4, v4, (one, host) => {
      const found = addressesOf(host, on('eth0', one))
      expect(found).toEqual(one === host && hostKind(host) === 'home' ? [host] : [])
    }),
  )
  const all = {
    ...on('lo', '127.0.0.1'),
    ...on('wlan0', '192.168.1.20', '100.64.9.9'),
    ...on('tailscale0', '100.101.102.103', 'fd7a:115c:a1e0::5', 'fe80::1'),
  }
  // 100.64.9.9 is a number from the provider.
  expect(addressesOf('box.example.ts.net', all)).toEqual(['100.101.102.103', 'fd7a:115c:a1e0::5'])
  expect(addressesOf('192.168.1.20', all)).toEqual(['192.168.1.20'])
  expect(addressesOf('box.example.ts.net', on('wlan0', '192.168.1.20', '100.64.9.9'))).toEqual([])
})

test('ports of Score’s other parts are refused', () => {
  for (const port of [8740, 8741, 8750, 8760, 8790, 8795, 8797, 80, 1023, 65_536, 1.5, Number.NaN])
    expect(whyNoPort(port), String(port)).not.toBe(null)
  expect(whyNoPort(DOOR_PORT)).toBe(null)
})

test('the settings are for their owner only, and a file with anything else in it opens nothing', () => {
  const home = folder()
  expect(readSettings(home)).toEqual({ port: DOOR_PORT, hosts: [] })
  const good = { port: 8799, hosts: ['192.168.1.20', 'box.example.ts.net'] }
  writeSettings(home, good)
  expect(readSettings(home)).toEqual(good)
  expect(statSync(join(home, 'network-door.json')).mode & 0o777).toBe(0o600)
  expect(doorHasName(home, 'box.example.ts.net')).toBe(true)
  expect(doorHasName(home, 'other.example.ts.net')).toBe(false)
  for (const hosts of [['0.0.0.0'], ['192.168.1.20', '::'], ['8.8.8.8'], 'x'])
    expect(() => writeSettings(home, { port: 8799, hosts: hosts as string[] })).toThrow()
  for (const text of ['', '{', '{"port":8795,"hosts":[]}', '{"port":8799,"hosts":["8.8.8.8"]}']) {
    writeFileSync(join(home, 'network-door.json'), text)
    expect(readSettings(home)).toHaveProperty('problem')
  }
})

test('a door’s key never is another’s: it has the address in it, and its mark', () => {
  const id = fc.stringMatching(/^[\w-]{43}$/)
  fc.assert(
    fc.property(id, id, v4, v4, (a, b, one, two) => {
      const key = doorKey(originAt(one, 8798), a)
      expect(isDoorKey(key)).toBe(true)
      expect(key).toMatch(/^[a-f0-9]{64}$/)
      if (a !== b) expect(doorKey(originAt(one, 8798), b)).not.toBe(key)
      if (one !== two) expect(doorKey(originAt(two, 8798), a)).not.toBe(key)
      expect(doorKey(originAt(one, 8799), a)).not.toBe(key)
    }),
  )
})

test('the link for `pair <address>`: for that address, else a reason; the file is used once', async () => {
  const home = folder()
  mkdirSync(home, { recursive: true })
  await new SecurityPassword(home).set('made-up password', undefined)
  const made: (string | undefined)[] = []
  const app = { pairing: { createToken: (door?: string) => (made.push(door), 'token') } }
  const networkDoor = {
    at: (host: string) =>
      host === '192.168.1.20' || host === 'fd00::1'
        ? { origin: originAt(host, 8798) }
        : { problem: `no door at ${host}` },
  }
  const link = (asked?: string) => {
    if (asked !== undefined) writeFileSync(join(home, 'pair-for'), `${asked}\n`)
    return askedPairingLink(home, 'http://127.0.0.1:8740', { app, networkDoor } as never)
  }
  expect(link()).toBe('http://127.0.0.1:8740/pair#token')
  for (const asked of ['192.168.1.20', '192.168.1.20:8798', 'https://192.168.1.20:8798/'])
    expect(link(asked)).toBe('https://192.168.1.20:8798/pair#token')
  for (const asked of ['fd00::1', 'https://[fd00::1]:8798'])
    expect(link(asked)).toBe('https://[fd00::1]:8798/pair#token')
  expect(link('8.8.8.8')).toBe('! no door at 8.8.8.8')
  expect(existsSync(join(home, 'pair-for'))).toBe(false)
  expect(made).toHaveLength(6)
})
