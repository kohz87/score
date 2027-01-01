// What the person set for the network door (decision 280), in one file of Score's home. `scripts/door.mjs` writes it and imports
// this file as it is, so there is only syntax here that Node can strip.
import { randomBytes } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { addressKind, parseAddress } from '../net/address.ts'

const SETTINGS_FILE = 'network-door.json'
/** What the running Score says about the door, for `scripts/score status` and `pair`. */
export const STATUS_FILE = 'network-door.status'
export const DOOR_PORT = 8798
/** Ports of Score's other parts, whatever of them runs now. */
const RESERVED = new Set([8740, 8741, 8750, 8760, 8790, 8795, 8797])

const TAILSCALE_NAME =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+\.ts\.net$/

/** Tailscale's own IPv6 network lies among the private ones. */
export const isTailscaleV6 = (bytes: Uint8Array): boolean =>
  bytes.length === 16 && Buffer.from(bytes.subarray(0, 6)).toString('hex') === 'fd7a115ca1e0'

/** Where a door can be: an address of a home network, or the ts.net name of this computer. Null: nowhere. */
export function hostKind(host: string): 'home' | 'tailscale' | null {
  if (TAILSCALE_NAME.test(host)) return 'tailscale'
  const bytes = parseAddress(host)
  if (!bytes || addressKind(bytes) !== 'private' || isTailscaleV6(bytes)) return null
  // Only the one spelling a browser has in its address line, and no IPv4 address inside an IPv6 one.
  if (bytes.length === 16 && ((bytes[0]! & 0xfe) !== 0xfc || inUrl(host) !== `[${host}]`))
    return null
  return 'home'
}

function inUrl(host: string): string {
  return new URL(`https://${host.includes(':') ? `[${host}]` : host}`).hostname
}

/** Why `hostKind` says no, for the person who typed it. */
export function whyNoDoor(host: string): string {
  const bytes = parseAddress(host)
  if (!bytes)
    return `"${host}" is no address of a home network. Give the number, e.g. 192.168.1.20.`
  if (bytes.every((byte) => byte === 0))
    return `${host} means every address of this computer. Name the one you want.`
  const kind = addressKind(bytes)
  if (kind === 'loopback') return `${host} is this computer itself, where Score is open already.`
  if (kind === 'shared' || isTailscaleV6(bytes))
    return `${host} is a Tailscale address. Use: scripts/score door tailscale`
  if (kind === 'private') return `Write ${host} in its short form.`
  return `${host} isn’t an address of a home network, so Score doesn’t open there.`
}

export function whyNoPort(port: number): string | null {
  if (!Number.isInteger(port) || port < 1024 || port > 65_535)
    return 'The port must be a number from 1024 to 65535.'
  return RESERVED.has(port) ? `Another part of Score uses port ${port}.` : null
}

const SettingsSchema = z.strictObject({
  port: z.number().refine((port) => whyNoPort(port) === null, 'not a port for this'),
  hosts: z
    .array(z.string().refine((host) => hostKind(host) !== null, 'not an address for this'))
    .max(8),
})
export type DoorSettings = z.infer<typeof SettingsSchema>

/** Without a file the door is off. One that can't be read keeps it shut too, and says so. */
export function readSettings(home: string): DoorSettings | { problem: string } {
  let text: string
  try {
    text = readFileSync(join(home, SETTINGS_FILE), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { port: DOOR_PORT, hosts: [] }
    return { problem: `${SETTINGS_FILE} can’t be read` }
  }
  try {
    return SettingsSchema.parse(JSON.parse(text))
  } catch {
    return {
      problem: `${SETTINGS_FILE} has something in it that Score doesn’t take. Set the door again with scripts/score door`,
    }
  }
}

export function writeSettings(home: string, settings: DoorSettings): void {
  writePrivate(
    join(home, SETTINGS_FILE),
    `${JSON.stringify(SettingsSchema.parse(settings), null, 2)}\n`,
  )
}

/** For its owner only, and never half written. */
export function writePrivate(path: string, text: string): void {
  const temp = `${path}.${randomBytes(6).toString('hex')}.tmp`
  try {
    writeFileSync(temp, text, { mode: 0o600, flag: 'wx' })
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}

export function originAt(host: string, port: number): string {
  return new URL(`https://${host.includes(':') ? `[${host}]` : host}:${port}`).origin
}
