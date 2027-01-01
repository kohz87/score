import { networkInterfaces } from 'node:os'
import { addressKind, parseAddress } from '../net/address.ts'
import { hostKind, isTailscaleV6 } from './settings.ts'

type Interfaces = ReturnType<typeof networkInterfaces>

/**
 * The addresses of this computer that belong to a host of the door, as they are now: a home address itself, or the numbers that
 * Tailscale gave this computer. Only these are ever listened on. Empty: it isn't there (yet).
 */
export function addressesOf(host: string, interfaces: Interfaces = networkInterfaces()): string[] {
  const all = Object.entries(interfaces).map(([name, list]) => ({
    name,
    addresses: (list ?? []).filter(({ internal }) => !internal).map(({ address }) => address),
  }))
  if (hostKind(host) === 'home')
    return all.some(({ addresses }) => addresses.includes(host)) ? [host] : []
  if (hostKind(host) !== 'tailscale') return []
  // Providers number their customers from the same range (100.64.0.0/10), so the network itself must be Tailscale's.
  return all
    .filter(({ name, addresses }) => name.startsWith('tailscale') || addresses.some(ofTailscale6))
    .flatMap(({ addresses }) => addresses)
    .filter((address) => ofTailscale6(address) || kindOf(address) === 'shared')
}

function kindOf(address: string) {
  const bytes = parseAddress(address)
  return bytes && addressKind(bytes)
}
function ofTailscale6(address: string): boolean {
  const bytes = parseAddress(address)
  return bytes !== null && isTailscaleV6(bytes)
}
