import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { SecurityPassword } from './auth/security-password.ts'
import type { Config } from './config.ts'
import {
  createNetworkDoor,
  type NetworkDoor,
  type NetworkDoorOptions,
} from './network-door/door.ts'
import { hostKind, readSettings } from './network-door/settings.ts'

/** Remote mode listens on the network itself, by settings of its own, so it has no second door. */
export function buildNetworkDoor(
  config: Config,
  hasPages: boolean,
  app: () => FastifyInstance | undefined,
  overrides: Partial<NetworkDoorOptions> = {},
): NetworkDoor | undefined {
  if (config.remote) return undefined
  return createNetworkDoor({
    ...{ home: config.home, ownPort: config.port, hasPages },
    say: (line, trouble) => (trouble ? app()?.log.warn(line) : app()?.log.info(line)),
    ...overrides,
  })
}

/** Whether this ts.net certificate is the door's, so that it is renewed. */
export function doorHasName(home: string, name: string): boolean {
  const settings = readSettings(home)
  return 'hosts' in settings && hostKind(name) === 'tailscale' && settings.hosts.includes(name)
}

/**
 * The link that `scripts/score pair [address]` asks for. The launcher leaves the address in a file, as it has no other way to say
 * it with a signal. An answer that begins with "!" is a reason, not a link.
 */
export function askedPairingLink(
  home: string,
  ownOrigin: string,
  server: { app: FastifyInstance; networkDoor: Pick<NetworkDoor, 'at'> | undefined },
): string {
  const file = join(home, 'pair-for')
  let asked = ''
  try {
    asked = readFileSync(file, 'utf8').trim().toLowerCase()
    rmSync(file, { force: true })
  } catch {
    // Nobody named an address.
  }
  const { pairing } = server.app
  if (!asked) return `${ownOrigin}/pair#${pairing.createToken()}`
  // As a number, a name, or copied from an address line.
  const host = asked
    .replace(/^https:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/^\[|\].*$/g, '')
    .replace(/^([^:]+):\d+$/, '$1')
  const at = server.networkDoor?.at(host) ?? { problem: 'This Score has no network door.' }
  if ('problem' in at) return `! ${at.problem}`
  // It guards pairing and the list of browsers, so it is there before the first one that isn't the owner's.
  if (!new SecurityPassword(home).isSet())
    return '! Set a security password first, then ask for the link again: scripts/score password'
  return `${at.origin}/pair#${pairing.createToken(at.origin)}`
}
