import fc from 'fast-check'
import { isIP } from 'node:net'
import { expect, test } from 'vitest'
import { addressKind, parseAddress, type AddressKind } from '../../src/net/address.ts'

// The slow model: the registry as ranges on whole numbers, written apart from the code (13 #18, R3-6b).
type Range = readonly [first: bigint, last: bigint, kind: AddressKind]
const v4 = (text: string) => text.split('.').reduce((n, part) => (n << 8n) + BigInt(part), 0n)
const range = (first: bigint, size: bigint, kind: AddressKind): Range => [
  first,
  first + size - 1n,
  kind,
]
const net4 = (text: string, prefix: number, kind: AddressKind) =>
  range(v4(text), 1n << BigInt(32 - prefix), kind)
const net6 = (groups: string, prefix: number, kind: AddressKind) =>
  range(BigInt(`0x${groups.padEnd(32, '0')}`), 1n << BigInt(128 - prefix), kind)

const METADATA_4 = [
  '169.254.169.254',
  '169.254.170.2',
  '169.254.170.23',
  '100.100.100.200',
  '168.63.129.16',
]
const METADATA_6 = [
  0xfd00_0ec2_0000_0000_0000_0000_0000_0254n,
  0xfd00_0ec2_0000_0000_0000_0000_0000_0023n,
  0xfd20_00ce_0000_0000_0000_0000_0000_0254n,
]
const MODEL_4: Range[] = [
  ...METADATA_4.map((text) => net4(text, 32, 'metadata')),
  net4('0.0.0.0', 8, 'special'),
  net4('10.0.0.0', 8, 'private'),
  net4('100.64.0.0', 10, 'shared'),
  net4('127.0.0.0', 8, 'loopback'),
  net4('169.254.0.0', 16, 'link_local'),
  net4('172.16.0.0', 12, 'private'),
  net4('192.0.0.0', 24, 'special'),
  net4('192.0.2.0', 24, 'special'),
  net4('192.88.99.0', 24, 'special'),
  net4('192.168.0.0', 16, 'private'),
  net4('198.18.0.0', 15, 'special'),
  net4('198.51.100.0', 24, 'special'),
  net4('203.0.113.0', 24, 'special'),
  net4('224.0.0.0', 4, 'special'),
  net4('240.0.0.0', 4, 'special'),
]
const MODEL_6: Range[] = [
  ...METADATA_6.map((n) => range(n, 1n, 'metadata')),
  net6('fc', 7, 'private'),
  net6('fe80', 10, 'link_local'),
  net6('2001', 23, 'special'),
  net6('20010db8', 32, 'special'),
  net6('3fff', 20, 'special'),
]
const WRAPS: [
  first: bigint,
  wrap: (n: bigint) => bigint,
  unwrap: (n: bigint) => bigint,
  size: bigint,
][] = [
  [0n, (n) => n, (n) => n, 1n << 32n],
  [0xffffn << 32n, (n) => (0xffffn << 32n) + n, (n) => n & 0xffffffffn, 1n << 32n],
  [0x64ff9bn << 96n, (n) => (0x64ff9bn << 96n) + n, (n) => n & 0xffffffffn, 1n << 32n],
  [
    0x2002n << 112n,
    (n) => (0x2002n << 112n) + (n << 80n),
    (n) => (n >> 80n) & 0xffffffffn,
    1n << 112n,
  ],
]
const find = (ranges: Range[], n: bigint) =>
  ranges.find(([first, last]) => n >= first && n <= last)?.[2]
const model4 = (n: bigint): AddressKind => find(MODEL_4, n) ?? 'public'
function model6(n: bigint): AddressKind {
  if (n === 1n) return 'loopback'
  for (const [first, , unwrap, size] of WRAPS)
    if (n >= first && n < first + size) return model4(unwrap(n))
  return find(MODEL_6, n) ?? (n >> 125n === 1n ? 'public' : 'special')
}

const bytes = (n: bigint, length: number) =>
  Uint8Array.from({ length }, (_, i) => Number((n >> BigInt(8 * (length - 1 - i))) & 255n))
const kind4 = (n: bigint) => addressKind(bytes(n, 4))
const kind6 = (n: bigint) => addressKind(bytes(n, 16))

const any4 = fc.oneof(
  fc.bigInt(0n, (1n << 32n) - 1n),
  fc.constantFrom(...MODEL_4).chain(([first, last]) => fc.bigInt(first, last)),
)
const any6 = fc.oneof(
  fc.bigInt(0n, (1n << 128n) - 1n),
  fc.bigInt(1n << 125n, (1n << 126n) - 1n),
  fc.constantFrom(...MODEL_6).chain(([first, last]) => fc.bigInt(first, last)),
  fc.tuple(fc.constantFrom(...WRAPS), any4).map(([[, wrap], n]) => wrap(n)),
)

test('addressKind is what the registry says, in both families and in every wrapped form (13 #18)', () => {
  fc.assert(
    fc.property(any4, (n) => {
      expect(kind4(n)).toBe(model4(n))
      for (const [, wrap] of WRAPS) expect(kind6(wrap(n))).toBe(model6(wrap(n)))
    }),
    { numRuns: 1000 },
  )
  fc.assert(
    fc.property(any6, (n) => {
      expect(kind6(n)).toBe(model6(n))
    }),
    { numRuns: 2000 },
  )
})

test('the borders of every range, one below and one above', () => {
  const max4 = (1n << 32n) - 1n
  for (const [first, last] of MODEL_4)
    for (const n of [first - 1n, first, last, last + 1n].filter((n) => n >= 0n && n <= max4)) {
      expect(kind4(n), n.toString(16)).toBe(model4(n))
      for (const [, wrap] of WRAPS) expect(kind6(wrap(n)), n.toString(16)).toBe(model6(wrap(n)))
    }
  const max6 = (1n << 128n) - 1n
  const wrapped = WRAPS.map(([first, , , size]) => range(first, size, 'special'))
  for (const [first, last] of [
    ...MODEL_6,
    ...wrapped,
    net6('2000', 3, 'public'),
    range(1n, 1n, 'loopback'),
  ])
    for (const n of [first - 1n, first, last, last + 1n].filter((n) => n >= 0n && n <= max6))
      expect(kind6(n), n.toString(16)).toBe(model6(n))
})

test('a cloud machine’s own settings are `metadata` or `special`, in every form (R3-6b)', () => {
  for (const text of METADATA_4) {
    expect(kind4(v4(text))).toBe('metadata')
    for (const [, wrap] of WRAPS)
      // `::a.b.c.d` and the others: the address inside decides.
      expect(kind6(wrap(v4(text)))).toBe('metadata')
    // Every place where 64:ff9b:1::/48 may hold an IPv4 address (RFC 6052: /48, /56, /64 and /96).
    const net = 0x0064_ff9b_0001n << 80n
    const [high, low] = [v4(text) >> 16n, v4(text) & 0xffffn]
    for (const inside of [
      (high << 64n) + (low << 40n),
      ((v4(text) >> 24n) << 64n) + ((v4(text) & 0xffffffn) << 32n),
      v4(text) << 24n,
      v4(text),
    ])
      expect(kind6(net + inside)).toBe('special')
  }
  for (const n of METADATA_6) expect(kind6(n)).toBe('metadata')
})

test('what isn’t 4 or 16 bytes is never public', () => {
  for (const length of [0, 1, 5, 8, 15, 17])
    expect(addressKind(new Uint8Array(length))).toBe('special')
})

test('an address is read as it is written, or not at all', () => {
  fc.assert(
    fc.property(any4, any6, (four, six) => {
      const text4 = bytes(four, 4).join('.')
      expect(parseAddress(text4)).toEqual(bytes(four, 4))
      const groups = six.toString(16).padStart(32, '0').match(/.{4}/g)!
      expect(parseAddress(groups.join(':'))).toEqual(bytes(six, 16))
      expect(parseAddress(new URL(`http://[${groups.join(':')}]`).hostname.slice(1, -1))).toEqual(
        bytes(six, 16),
      )
      expect(parseAddress(`::ffff:${text4}`)).toEqual(bytes((0xffffn << 32n) + four, 16))
    }),
    { numRuns: 500 },
  )
})

test('it reads exactly the forms Node does, but for zones', () => {
  const piece = fc.constantFrom(
    '0',
    '1',
    '00',
    '255',
    '256',
    'ff',
    'fffff',
    ':',
    '::',
    '.',
    '1.2.3.4',
    '%1',
    'g',
    ' ',
    '-',
  )
  fc.assert(
    fc.property(fc.array(piece, { maxLength: 17 }), (pieces) => {
      const text = pieces.join('')
      const family = text.includes('%') ? 0 : isIP(text)
      expect(parseAddress(text)?.length ?? 0, text).toBe(family === 4 ? 4 : family === 6 ? 16 : 0)
    }),
    { numRuns: 5000 },
  )
})

test.each([
  '0x7f.1', '2130706433', '127.1', '0177.0.0.1', '127.0.0.01', '127.0.0.1.', ' 127.0.0.1', '127.0.0.1\n', '１２７.0.0.1',
  '[::1]', '::1%lo', 'fe80::1%eth0', ':::', '1::2::3', '1:2:3:4:5:6:7:8::', '1:2:3:4:5:6:7', '1.2.3.4::', '::1.2.3', '', ':',
])('not an address: %j', (text) => {
  expect(parseAddress(text)).toBeNull()
}) // prettier-ignore
