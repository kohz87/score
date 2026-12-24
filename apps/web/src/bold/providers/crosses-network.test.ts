import fc from 'fast-check'
import { expect, test } from 'vitest'
import { crossesNetworkOpen } from './crosses-network.ts'

test.each([
  ['http://192.168.1.20:8888', true],
  ['http://search.lan', true],
  ['http://localhost.example.com', true],
  ['http://127.0.0.1.example.com', true],
  ['http://localhost:8888', false],
  ['http://127.0.0.1:8888/', false],
  ['http://[::1]:8888', false],
  ['https://192.168.1.20', false],
  ['', false],
  ['not an address', false],
])('%s crosses the network in the open: %s', (address, open) => {
  expect(crossesNetworkOpen(address)).toBe(open)
})

test('nothing on this computer itself is said to cross a network', () => {
  fc.assert(
    fc.property(
      fc.nat(255),
      fc.nat(255),
      fc.nat(255),
      fc.integer({ min: 1, max: 65535 }),
      (b, c, d, port) => {
        expect(crossesNetworkOpen(`http://127.${b}.${c}.${d}:${port}`)).toBe(false)
      },
    ),
  )
})
