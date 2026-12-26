import { networkInterfaces } from 'node:os'
import { addressKind, parseAddress, unwrapped } from '../net/address.ts'

// From which side somebody comes, and where Score is at home (decision 232).

export type Place = 'home' | 'outside'

/** Only what no router sends on over the internet counts as home. What can't be read is outside. */
export function placeOf(address: string): Place {
  const bytes = parseAddress(address)
  if (!bytes) return 'outside'
  return ['private', 'loopback', 'link_local'].includes(addressKind(unwrapped(bytes)))
    ? 'home'
    : 'outside'
}

/** Networks that programs make inside this computer: no phone is in one of them. */
const INSIDE = /^(?:docker|br-|veth|virbr|cni|flannel|podman|lxc|lxd)/

/** The addresses that a phone in the same network can use. The door listens on IPv4 only, so only those. */
export function homeAddresses(interfaces = networkInterfaces()): string[] {
  return Object.entries(interfaces)
    .filter(([name]) => !INSIDE.test(name))
    .flatMap(([, all]) => all ?? [])
    .filter(({ family, internal, address }) => {
      const bytes = parseAddress(address)
      return family === 'IPv4' && !internal && bytes !== null && addressKind(bytes) === 'private'
    })
    .map(({ address }) => address)
    .slice(0, 4)
}
