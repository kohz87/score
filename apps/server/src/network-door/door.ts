import { rmSync } from 'node:fs'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { addressesOf } from './addresses.ts'
import { endsSoon, readCertificate, type DoorCertificate } from './certificate.ts'
import { openDoorAt, type DoorListener } from './listener.ts'
import { hostKind, originAt, readSettings, STATUS_FILE, writePrivate } from './settings.ts'

// The network door (decision 280): Score in local mode, also at named addresses of this computer, by HTTPS and with every rule of
// remote mode. Off until the person names an address. It looks again every few seconds, so an address that comes later opens later,
// and nothing here ever keeps Score from starting.

export interface NetworkDoorOptions {
  home: string
  /** Score's own port, which this one can't be. */
  ownPort: number
  /** Without the built pages there is nothing to open. */
  hasPages: boolean
  /** For Score's log, each time something changed. */
  say(this: void, line: string, trouble: boolean): void
  addressesOf?: (host: string) => string[]
  now?: () => number
  everyMs?: number
}
export type NetworkDoor = ReturnType<typeof createNetworkDoor>

interface Open {
  host: string
  origin: string
  port: number
  signature: string
  listener: DoorListener
}

export function createNetworkDoor(options: NetworkDoorOptions) {
  const { home, say, now = Date.now } = options
  const addressesNow = options.addressesOf ?? ((host: string) => addressesOf(host))
  /** By host and address: a ts.net name can have two. */
  const open = new Map<string, Open>()
  const certificates = new Map<string, DoorCertificate>()
  /** Each host as it stands: open there, or why not. */
  let hosts = new Map<string, { origin: string; why: string | null; note: string }>()
  let app: FastifyInstance | undefined
  let timer: NodeJS.Timeout | undefined
  let stopped = false
  let said = ''
  let last: Promise<void> = Promise.resolve()

  async function openAt(host: string, address: string, port: number, certificate: DoorCertificate) {
    const origin = originAt(host, port)
    const listener = await openDoorAt({
      ...{ address, port, origin, certificate, app: app!, home },
      ownAuthority: hostKind(host) === 'home',
      onError: (error) => app!.log.error({ err: error }, 'The network door had trouble'),
    })
    open.set(`${host} ${address}`, {
      ...{ host, origin, port, listener, signature: certificate.signature },
    })
  }

  /** Opens what can be opened at this host, and says why nothing is open there. */
  async function lookAt(host: string, port: number, addresses: string[]): Promise<string | null> {
    if (!options.hasPages) return 'Score was started without its built pages (pnpm build)'
    if (port === options.ownPort) return `Score itself has port ${port}`
    if (port === app?.phoneDoor?.port())
      return `the door for phones has port ${port}, which a router may forward. Run: scripts/score door port <number>`
    const isOpen = () => [...open.values()].some((one) => one.host === host)
    const found = readCertificate(home, host, now(), certificates.get(host))
    if ('problem' in found) {
      // What is open stays so with the certificate it has: files are missing for a moment while they are renewed.
      return isOpen() ? null : found.problem
    }
    certificates.set(host, found)
    if (!addresses.length)
      return hostKind(host) === 'tailscale'
        ? 'Tailscale isn’t up on this computer'
        : 'this computer doesn’t have that address now'
    let why: string | null = null
    for (const address of addresses) {
      const there = open.get(`${host} ${address}`)
      if (there) {
        if (there.signature !== found.signature) there.listener.renew(found)
        there.signature = found.signature
        continue
      }
      try {
        await openAt(host, address, port, found)
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException
        why =
          code === 'EADDRINUSE'
            ? `another program has port ${port} there`
            : `it couldn’t be opened (${code ?? 'unknown trouble'})`
      }
    }
    return isOpen() ? null : why
  }

  async function look(): Promise<void> {
    if (stopped || !app) return
    const settings = readSettings(home)
    const { port, hosts: named } = 'problem' in settings ? { port: 0, hosts: [] } : settings
    const addresses = new Map(named.map((host) => [host, addressesNow(host)]))
    for (const [key, one] of open) {
      const address = key.slice(one.host.length + 1)
      if (one.port === port && addresses.get(one.host)?.includes(address)) continue
      open.delete(key)
      await one.listener.close()
    }
    for (const host of certificates.keys()) if (!addresses.has(host)) certificates.delete(host)
    const next: typeof hosts = new Map()
    for (const [host, mine] of addresses) {
      const why = await lookAt(host, port, mine)
      const known = certificates.get(host)
      const note = known ? endsSoon(host, known, now()) : ''
      next.set(host, { origin: originAt(host, port), why, note })
    }
    hosts = next
    tell('problem' in settings ? settings.problem : null)
  }

  function tell(problem: string | null): void {
    const lines = [...hosts].map(([host, { origin, why, note }]) =>
      why === null
        ? `Also open at ${origin} (a pairing link for it: scripts/score pair ${host})${note}`
        : `Not open at ${origin}: ${why}`,
    )
    if (problem) lines.push(`The network door is shut: ${problem}`)
    const text = lines.map((line) => `${line}\n`).join('')
    if (text === said) return
    for (const line of lines)
      if (!said.includes(`${line}\n`)) say(line, !line.startsWith('Also open'))
    if (!text) say('The network door is off', false)
    said = text
    try {
      if (text) writePrivate(join(home, STATUS_FILE), text)
      else rmSync(join(home, STATUS_FILE), { force: true })
    } catch (error) {
      app?.log.error({ err: error }, 'The state of the network door couldn’t be written down')
    }
  }

  /** One after another, and never a rejection: the next look tries again. */
  function lookNow(): Promise<void> {
    last = last.then(look).catch((error: unknown) => {
      app?.log.error({ err: error }, 'The network door had trouble')
    })
    return last
  }

  return {
    /** Ends when it has looked once. Nobody needs to wait for it. */
    start(server: FastifyInstance): Promise<void> {
      app = server
      rmSync(join(home, STATUS_FILE), { force: true })
      timer = setInterval(() => void lookNow(), options.everyMs ?? 5_000)
      timer.unref()
      return lookNow()
    },
    look: lookNow,
    /** Where it is open now. */
    origins: (): string[] => [...new Set([...open.values()].map(({ origin }) => origin))],
    /** For a pairing link: the address of this host, or why there is none. */
    at(host: string): { origin: string } | { problem: string } {
      const found = hosts.get(host)
      if (!found)
        return {
          problem: hosts.size
            ? `There is no door at ${host}. There is one at: ${[...hosts.keys()].join(', ')}`
            : 'The network door is off. scripts/score door says how to open it.',
        }
      return found.why === null
        ? { origin: found.origin }
        : { problem: `Not open at ${found.origin}: ${found.why}` }
    },
    async stop(): Promise<void> {
      stopped = true
      clearInterval(timer)
      await last
      const all = [...open.values()]
      open.clear()
      await Promise.all(all.map(({ listener }) => listener.close()))
      rmSync(join(home, STATUS_FILE), { force: true })
    },
  }
}
