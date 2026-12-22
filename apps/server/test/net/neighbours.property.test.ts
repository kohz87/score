import fc from 'fast-check'
import { isIP } from 'node:net'
import { expect, test } from 'vitest'
import { isNeighbour, parseAddress } from '../../src/net/address.ts'
import { pinnedRequest } from '../../src/net/pinned-client.ts'
import { NODE_DEPS } from '../../src/net/pinned-deps.ts'
import { fakeNet, PUBLIC, RULE } from './pinned-helpers.ts'

const group = fc.nat({ max: 0xffff })
/** A public IPv6 network, away from the special ranges. */
const network = fc.tuple(group, group, group)
const v6 = (net: number[], host: number[]) =>
  [0x2a00, ...net, ...host].map((n) => n.toString(16)).join(':')
const host = fc.tuple(group, group, group, group)
const ask = (address: string, own: { address: string; prefix: number }[], allow = RULE.allow) => {
  const fake = fakeNet({ names: { 'pages.example': [[address]] }, own })
  const request = { method: 'GET', path: '/' } as const
  return pinnedRequest({ ...RULE, allow }, request, new AbortController().signal, fake.net).then(
    async ({ body }) => (await body.cancel(), fake.connects.length),
    (error: { code: string }) => [error.code, fake.connects.length],
  )
}

test('a public IPv6 address in one network with this computer is refused before a connection (R3-6e)', async () => {
  await fc.assert(
    fc.asyncProperty(
      network,
      network,
      host,
      host,
      fc.constantFrom(64, 128),
      async (net, elsewhere, mine, theirs, prefix) => {
        const own = [
          { address: '::1', prefix: 128 },
          { address: v6(net, mine), prefix },
        ]
        expect(await ask(v6(net, theirs), own)).toEqual(['address', 0])
        // What a person typed and marked as local may be next door.
        expect(await ask(v6(net, theirs), own, 'typed_local')).toBe(1)
        if (net.join() !== elsewhere.join()) expect(await ask(v6(elsewhere, theirs), own)).toBe(1)
      },
    ),
    { numRuns: 100 },
  )
})

test('a public IPv4 network of this computer is refused, also inside an IPv6 address', async () => {
  const own = [{ address: '93.184.215.1', prefix: 24 }]
  for (const address of [PUBLIC, `::ffff:${PUBLIC}`, `64:ff9b::${PUBLIC}`, '2002:5db8:d70e::1'])
    expect(await ask(address, own), address).toEqual(['address', 0])
  expect(await ask('93.184.216.14', own)).toBe(1)
  // Its loopback and private networks say nothing about a public address.
  for (const one of ['::1', 'fe80::1', '10.0.0.2'])
    expect(isNeighbour(parseAddress(`::ffff:${PUBLIC}`)!, [{ address: one, prefix: 0 }])).toBe(
      false,
    )
})

test('the real list is this computer’s addresses, each with a size', () => {
  for (const { address, prefix } of NODE_DEPS.ownAddresses()) {
    expect(isIP(address)).toBeGreaterThan(0)
    expect(prefix).toBeGreaterThanOrEqual(0)
    expect(prefix).toBeLessThanOrEqual(isIP(address) === 4 ? 32 : 128)
  }
})
