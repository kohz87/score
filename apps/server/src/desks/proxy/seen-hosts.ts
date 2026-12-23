import { redactKeys } from '../../redact-keys.ts'
import type { DeskId } from '../types.ts'

// Which hosts a desk reached, for "What this screen reached" and the log. Never a path, a query or a header: they can hold
// secrets. A name can hold one too, so a key in it is taken out.

export interface SeenHost {
  host: string
  times: number
  /** Both directions together; a connection's bytes are added when it ends. */
  bytes: number
  lastAt: number
}

/** A connection was made, or one ended and had moved `bytes`. */
export type HostEvent =
  | { desk: DeskId; host: string; kind: 'reached' }
  | { desk: DeskId; host: string; kind: 'ended'; bytes: number }

export interface SeenHosts {
  note(event: HostEvent): void
  /** The last one reached first. */
  list(desk: DeskId): SeenHost[]
  /** When the agent is removed. */
  forget(desk: DeskId): void
}

/** A page can make up any number of names under one of its own. */
export const MAX_HOSTS = 500
export const MAX_LINES_AN_HOUR = 200
const HOUR = 3_600_000

interface Desk {
  /** In the order they were last reached. */
  hosts: Map<string, SeenHost>
  hour: number
  logged: Set<string>
}

export function createSeenHosts(deps: {
  now: () => number
  log: (line: string) => void
}): SeenHosts {
  const desks = new Map<DeskId, Desk>()

  function log(id: DeskId, desk: Desk, host: string, at: number): void {
    const hour = Math.floor(at / HOUR)
    if (desk.hour !== hour) {
      desk.hour = hour
      desk.logged.clear()
    }
    if (desk.logged.has(host) || desk.logged.size > MAX_LINES_AN_HOUR) return
    desk.logged.add(host)
    deps.log(
      desk.logged.size > MAX_LINES_AN_HOUR
        ? `The screen of ${id} reached more hosts this hour than are listed here`
        : `The screen of ${id} reached ${host}`,
    )
  }

  return {
    note(event) {
      const host = redactKeys(event.host)
      let desk = desks.get(event.desk)
      if (event.kind === 'ended') {
        const seen = desk?.hosts.get(host)
        if (seen) seen.bytes += event.bytes
        return
      }
      if (!desk) desks.set(event.desk, (desk = { hosts: new Map(), hour: -1, logged: new Set() }))
      const at = deps.now()
      const before = desk.hosts.get(host)
      desk.hosts.delete(host)
      desk.hosts.set(host, {
        host,
        times: (before?.times ?? 0) + 1,
        bytes: before?.bytes ?? 0,
        lastAt: at,
      })
      if (desk.hosts.size > MAX_HOSTS) desk.hosts.delete(desk.hosts.keys().next().value!)
      log(event.desk, desk, host, at)
    },
    list: (id) => [...(desks.get(id)?.hosts.values() ?? [])].reverse().map((one) => ({ ...one })),
    forget: (id) => void desks.delete(id),
  }
}
