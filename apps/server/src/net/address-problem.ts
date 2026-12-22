import { BlockList, isIP } from 'node:net'

// Where a cloud machine hands out its own credentials: all of 169.254.0.0/16 (several clouds, more than one address each)
// and Alibaba's 100.100.100.200. A rule for IPv4 also covers it written as IPv6 (`::ffff:…`); the other ways to wrap one
// are listed.
const METADATA = new BlockList()
METADATA.addSubnet('169.254.0.0', 16, 'ipv4')
METADATA.addSubnet('::a9fe:0', 112, 'ipv6')
METADATA.addSubnet('64:ff9b::a9fe:0', 112, 'ipv6')
METADATA.addSubnet('2002:a9fe::', 32, 'ipv6')
METADATA.addAddress('100.100.100.200', 'ipv4')
METADATA.addAddress('::6464:64c8', 'ipv6')
METADATA.addAddress('64:ff9b::6464:64c8', 'ipv6')
METADATA.addSubnet('2002:6464:64c8::', 48, 'ipv6')
METADATA.addAddress('fd00:ec2::254', 'ipv6')
METADATA.addAddress('fd00:ec2::23', 'ipv6')
const METADATA_NAMES = new Set(['metadata', 'metadata.google.internal', 'metadata.goog'])

const PRIVATE = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const)
  PRIVATE.addSubnet(net, prefix, 'ipv4')
const MAPPED = new BlockList()
MAPPED.addSubnet('::ffff:0:0', 96, 'ipv6')
/** Everything public in IPv6 lies here. */
const PUBLIC_V6 = new BlockList()
PUBLIC_V6.addSubnet('2000::', 3, 'ipv6')
/** Except 6to4: an IPv4 address in another form, also a private one. No provider is reached that way. */
const SIX_TO_FOUR = new BlockList()
SIX_TO_FOUR.addSubnet('2002::', 16, 'ipv6')

function isPrivate(host: string): boolean {
  const family = isIP(host)
  if (family === 4) return PRIVATE.check(host, 'ipv4')
  if (family === 6)
    return MAPPED.check(host, 'ipv6')
      ? PRIVATE.check(host, 'ipv6')
      : !PUBLIC_V6.check(host, 'ipv6') || SIX_TO_FOUR.check(host, 'ipv6')
  return !host.includes('.') || /\.(?:localhost|local|internal|lan|home\.arpa)$/.test(host)
}

/**
 * Why a provider's address can't be used, as a sentence, or null. It judges what was typed: a public name can still lead to
 * a private address (design 5.4, closed in R3).
 */
export function addressProblem(url: string, local: boolean): string | null {
  if (!URL.canParse(url)) return "This isn't a web address."
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
    return 'The address must start with https://.'
  if (parsed.username || parsed.password)
    return 'Leave the user name and password out of the address.'
  if (parsed.href.includes('?') || parsed.href.includes('#'))
    return 'Leave everything from the "?" or "#" on out of the address.'
  // The URL parser already turned 0xa9.254.43518 and the like into the usual form.
  const host = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  const family = isIP(host)
  if (METADATA_NAMES.has(host) || (family && METADATA.check(host, family === 4 ? 'ipv4' : 'ipv6')))
    return "This address belongs to a cloud machine's own settings. Score never connects to it."
  if (!local && parsed.protocol === 'http:')
    return 'The address must start with https://. Only a server marked as local may use http://.'
  if (!local && isPrivate(host))
    return 'This address is in a private network. Mark the server as local to use it.'
  return null
}
