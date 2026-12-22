export type AddressKind =
  'public' | 'loopback' | 'private' | 'link_local' | 'shared' | 'metadata' | 'special'

function parseV4(text: string): number[] | null {
  const parts = text.split('.')
  if (parts.length !== 4) return null
  // No leading zero: some readers take `010` for eight.
  if (!parts.every((part) => /^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)) return null
  return parts.map(Number)
}

/** The bytes of some groups of an IPv6 address; an IPv4 address may stand in the place of the last two. */
function parseGroups(text: string, mayEndInV4: boolean): number[] | null {
  if (text === '') return []
  const bytes: number[] = []
  const groups = text.split(':')
  for (const [index, group] of groups.entries()) {
    if (/^[0-9a-f]{1,4}$/i.test(group)) {
      const value = parseInt(group, 16)
      bytes.push(value >> 8, value & 255)
      continue
    }
    const v4 = mayEndInV4 && index === groups.length - 1 ? parseV4(group) : null
    if (!v4) return null
    bytes.push(...v4)
  }
  return bytes
}

/** 4 or 16 bytes, or null. Strict forms only: nothing that two readers could take for two addresses, and no zone. */
export function parseAddress(text: string): Uint8Array | null {
  if (text.length > 45) return null
  if (!text.includes(':')) {
    const v4 = parseV4(text)
    return v4 && Uint8Array.from(v4)
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const [before, after] = halves as [string, string | undefined]
  const head = parseGroups(before, after === undefined)
  const tail = parseGroups(after ?? '', true)
  if (!head || !tail) return null
  const missing = 16 - head.length - tail.length
  // `::` stands for one group or more.
  if (after === undefined ? missing !== 0 : missing < 2) return null
  return Uint8Array.from([...head, ...new Array<number>(missing).fill(0), ...tail])
}

type Range = readonly [net: string, prefix: number, kind: AddressKind]
type Rule = readonly [net: Uint8Array, prefix: number, kind: AddressKind]
const bytesOf = (text: string): Uint8Array => {
  const bytes = parseAddress(text)
  if (!bytes) throw new Error('A range that is no address')
  return bytes
}
const rules = (ranges: readonly Range[]): Rule[] =>
  ranges.map(([net, prefix, kind]) => [bytesOf(net), prefix, kind])

// The first row that matches decides. Where a cloud machine hands out its own credentials stands first.
const V4 = rules([
  ['169.254.169.254', 32, 'metadata'],
  ['169.254.170.2', 32, 'metadata'],
  ['169.254.170.23', 32, 'metadata'],
  ['100.100.100.200', 32, 'metadata'],
  ['168.63.129.16', 32, 'metadata'],
  ['0.0.0.0', 8, 'special'],
  ['10.0.0.0', 8, 'private'],
  ['100.64.0.0', 10, 'shared'],
  ['127.0.0.0', 8, 'loopback'],
  ['169.254.0.0', 16, 'link_local'],
  ['172.16.0.0', 12, 'private'],
  ['192.0.0.0', 24, 'special'],
  ['192.0.2.0', 24, 'special'],
  ['192.88.99.0', 24, 'special'],
  ['192.168.0.0', 16, 'private'],
  ['198.18.0.0', 15, 'special'],
  ['198.51.100.0', 24, 'special'],
  ['203.0.113.0', 24, 'special'],
  ['224.0.0.0', 4, 'special'],
  ['240.0.0.0', 4, 'special'],
])
const V6 = rules([
  ['fd00:ec2::254', 128, 'metadata'],
  ['fd00:ec2::23', 128, 'metadata'],
  ['fd20:ce::254', 128, 'metadata'],
  ['::1', 128, 'loopback'],
  ['fc00::', 7, 'private'],
  ['fe80::', 10, 'link_local'],
  // Teredo (2001::/32) is in here.
  ['2001::', 23, 'special'],
  ['2001:db8::', 32, 'special'],
  ['3fff::', 20, 'special'],
  ['2000::', 3, 'public'],
])
// Where an IPv4 address lies inside an IPv6 one: the prefix, and the first byte. 64:ff9b:1::/48 isn't here: each network
// chooses for itself which bits hold the address, so no reading of it is safe, and it stays `special`.
const WRAPPED = [
  [bytesOf('::ffff:0:0'), 96, 12],
  [bytesOf('::'), 96, 12],
  [bytesOf('64:ff9b::'), 96, 12],
  [bytesOf('2002::'), 16, 2],
] as const

function inside(bytes: Uint8Array, net: Uint8Array, prefix: number): boolean {
  const whole = prefix >> 3
  for (let i = 0; i < whole; i += 1) if (bytes[i] !== net[i]) return false
  const rest = prefix & 7
  return rest === 0 || (bytes[whole]! ^ net[whole]!) >> (8 - rest) === 0
}

/** The IPv4 address inside an IPv6 one, or the address itself. */
export function unwrapped(bytes: Uint8Array): Uint8Array {
  if (bytes.length !== 16) return bytes
  const wrapped = WRAPPED.find(([net, prefix]) => inside(bytes, net, prefix))
  return wrapped ? bytes.subarray(wrapped[2], wrapped[2] + 4) : bytes
}

/** An address of this computer, and how many of its bits name the network it is in. */
export interface OwnAddress {
  address: string
  prefix: number
}

/**
 * Whether a public address is this computer's own or a neighbour's: in IPv6 every device at home has one, and only the router
 * keeps strangers out. An IPv6 network is a /64 or larger, also where the computer was told its own address only.
 */
export function isNeighbour(bytes: Uint8Array, own: readonly OwnAddress[]): boolean {
  return own.some(({ address, prefix }) => {
    const net = parseAddress(address)
    // The others are refused by their kind already.
    if (!net || addressKind(net) !== 'public') return false
    return net.length === 4
      ? unwrapped(bytes).length === 4 && inside(unwrapped(bytes), net, prefix)
      : bytes.length === 16 && inside(bytes, net, Math.min(prefix, 64))
  })
}

/** What kind of address this is. An IPv4 address inside an IPv6 one decides for it, and what no rule knows is never `public`. */
export function addressKind(bytes: Uint8Array): AddressKind {
  if (bytes.length === 4)
    return V4.find(([net, prefix]) => inside(bytes, net, prefix))?.[2] ?? 'public'
  if (bytes.length !== 16) return 'special'
  // `::1` is also inside `::/96`, so what has a rule of its own comes first; no rule covers another wrapped address.
  const known = V6.find(([net, prefix]) => inside(bytes, net, prefix))?.[2]
  if (known !== undefined && known !== 'public') return known
  const v4 = unwrapped(bytes)
  return v4.length === 4 ? addressKind(v4) : (known ?? 'special')
}
