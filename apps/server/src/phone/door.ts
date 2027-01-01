import type { Devices, PhoneLinkCode } from '@score/contract'
import type { Server } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import type { Sealer } from '../auth/sealing.ts'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import { forgetKnownSecret, registerKnownSecret } from '../redact.ts'
import { actsOf } from './acts.ts'
import { DOOR_LIMITS, Gate, type GateLimits } from './gate.ts'
import { identityOf, makeIdentity } from './identity.ts'
import { DoorMark, newMark } from './mark.ts'
import { listen, type Guest, type Listener } from './listener.ts'
import { openLinking, type LinkSession } from './linking.ts'
import { homeAddresses } from './places.ts'
import {
  addPhone,
  doorOf,
  forgetIdentity,
  idOfKey,
  lockOut,
  phonesOf,
  removePhone,
  setAddress,
  setMark,
  setOn,
} from './store.ts'
import { Strangers } from './strangers.ts'

// The door for linked phones (decision 232): opened and shut by a person, and nothing else in Score needs it. When it can't open,
// Settings says why and Score goes on.

export interface DoorOptions {
  db: ScoreDb
  sealer: Sealer
  clock: () => number
  /** Every address of this computer, or 127.0.0.1 in fake mode and tests. IPv4 only: a router opens IPv6 in ways of its own. */
  host: '0.0.0.0' | '127.0.0.1'
  /** The ports that Score has itself, or that a router must never send here. */
  taken: readonly number[]
  /** The app's API, made when the door opens for the first time. */
  api(this: void): Promise<Server>
  onError(this: void, error: unknown): void
  /** Where what mustn't come back with a backup is written, outside the home, and the name of this home there. */
  outside: { dir: string; scope: string }
  onStrangers?(this: void, count: number, port: number): void
  limits?: GateLimits
  retryMs?: number
}
/** After a phone's TLS handshake began. A phone on a poor network needs two or three seconds. */
const HANDSHAKE_MS = 10_000
const MOST = 128
const MOST_EACH = 12

export type Door = ReturnType<typeof createDoor>

export function createDoor(options: DoorOptions) {
  const { db, sealer, clock, host, onError } = options
  const mark = new DoorMark(options.outside.dir, options.outside.scope)
  const strangers = new Strangers(clock, (count) => options.onStrangers?.(count, db.read(doorOf).port)) // prettier-ignore
  const gate = new Gate(options.limits ?? DOOR_LIMITS, clock)
  let listener: Listener | null = null
  let link: LinkSession | null = null
  let trouble: Devices['door']['trouble'] = null
  let retry: NodeJS.Timeout | undefined
  let ended = false
  /** Opening and shutting one after another, so that the last one counts. */
  let last: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = last.then(work)
    last = next.catch(() => undefined)
    return next
  }

  /** Whatever a backup mustn't bring back goes through here. */
  function change<T>(work: (sqlite: DatabaseSync) => T): T {
    const next = newMark()
    const done = db.tx((sqlite) => {
      setMark(sqlite, next)
      return work(sqlite)
    })
    try {
      mark.write(next)
    } catch (error) {
      // It counts all the same. At the next start the door is shut and the phones are gone, for nobody can tell any more.
      onError(error)
    }
    return done
  }
  const now = mark.read()
  if (db.tx((sqlite) => lockOut(sqlite, now))) change(() => undefined)

  /** Never before a person switched it on: that stands in the database, and it is read here each time. */
  async function open(): Promise<void> {
    clearTimeout(retry)
    const { on, port } = db.read(doorOf)
    if (!on || ended || listener) return
    const identity = db.read((sqlite) => identityOf(sqlite, sealer))
    if (identity === null || identity === 'lost') return void (trouble = 'key_lost')
    try {
      const http = await options.api()
      listener = await listen({
        ...{ host, port, identity, http, gate },
        ...{ handshakeMs: HANDSHAKE_MS, most: MOST, mostEach: MOST_EACH },
        admit: (spki) => db.read((sqlite) => idOfKey(sqlite, spki)),
        onStranger: () => strangers.came(),
      })
      trouble = null
    } catch (error) {
      const inUse = error instanceof Error && 'code' in error && error.code === 'EADDRINUSE'
      if (trouble === null && !inUse) onError(error)
      trouble = inUse ? 'port_taken' : 'failed'
      retry = setTimeout(() => void inTurn(open).catch(onError), options.retryMs ?? 30_000)
      retry.unref()
    }
  }
  async function shut(): Promise<void> {
    clearTimeout(retry)
    const [oldListener, oldLink] = [listener, link]
    listener = link = null
    trouble = null
    await Promise.all([oldListener?.close(), oldLink?.close()])
  }
  const mustBeShut = () => {
    if (db.read(doorOf).on) throw new HttpError(409, 'conflict', 'Close the door first.')
  }
  /** Its key is worthless from here on. `drop` ends its connections. */
  function unlink(id: string, also?: (sqlite: DatabaseSync) => void): boolean {
    const was = change((sqlite) => {
      also?.(sqlite)
      return removePhone(sqlite, id)
    })
    gate.forget(id)
    return was
  }
  /** Only the page that began it. */
  const mine = (owner: string) => (link?.owner === owner ? link : null)

  return {
    /** At the start of Score: opens only what was open. */
    start: () => inTurn(open).catch(onError),
    /** At the end of Score; what was switched on stays on. */
    stop: () => {
      ended = true
      return inTurn(shut)
    },
    switchOn: () =>
      inTurn(async () => {
        const identity = db.read((sqlite) => identityOf(sqlite, sealer))
        if (identity === 'lost')
          throw new HttpError(409, 'key_lost', 'Score can’t read its own key any more. Start anew first.') // prettier-ignore
        change((sqlite) => {
          if (identity === null) makeIdentity(sqlite, sealer)
          setOn(sqlite, true)
        })
        await open()
      }),
    switchOff: () => {
      // Not in turn: whatever is under way, the person's word stands at once and every connection ends.
      change((sqlite) => setOn(sqlite, false))
      for (const { id } of db.read(phonesOf)) listener?.drop(id)
      return inTurn(shut)
    },
    setAddress(address: Parameters<typeof setAddress>[1]) {
      mustBeShut()
      if (options.taken.includes(address.port))
        throw new HttpError(400, 'bad_request', 'Another part of Score uses this port. Pick a different one.') // prettier-ignore
      db.tx((sqlite) => setAddress(sqlite, address))
    },
    /** Another key for Score, so every phone has to be linked again. */
    renew: () =>
      inTurn(async () => {
        await shut()
        for (const { id } of db.read(phonesOf)) gate.forget(id)
        change(forgetIdentity)
      }),
    remove(id: string) {
      const was = unlink(id)
      listener?.drop(id)
      if (!was) throw new HttpError(404, 'not_found', 'Couldn’t find that phone.')
    },
    /** The port it has or would have: whatever else listens in the network can't have it. */
    port: (): number => db.read(doorOf).port,
    unlink,
    drop: (id: string) => listener?.drop(id),
    guestOf: (socket: unknown): Guest | null => listener?.guestOf(socket) ?? null,

    devices(owner: string): Devices {
      const { on, port, outside, putBack } = db.read(doorOf)
      return {
        door: {
          ...{ on, port, outside, trouble: on ? trouble : null, open: listener !== null },
          ...{ home: homeAddresses(), strangers: strangers.many, putBack },
        },
        phones: db.read(phonesOf).map((phone) => ({
          ...{ id: phone.id, name: phone.name, linkedAt: phone.linkedAt },
          ...{ lastSeenAt: phone.lastSeenAt, lastPlace: phone.lastPlace },
          ...{ here: listener?.has(phone.id) ?? false, approves: phone.approvalKey !== null },
        })),
        link: mine(owner)?.look() ?? null,
        acts: db.read(actsOf),
      }
    },
    beginLink: (owner: string): Promise<PhoneLinkCode> =>
      inTurn(async () => {
        const { outside, port } = db.read(doorOf)
        const identity = db.read((sqlite) => identityOf(sqlite, sealer))
        if (!listener || !identity || identity === 'lost')
          throw new HttpError(409, 'conflict', 'Open the door first. A phone can’t be linked while it’s shut.') // prettier-ignore
        const home = host === '127.0.0.1' ? [host] : homeAddresses()
        if (!home.length)
          throw new HttpError(409, 'no_network', 'This computer isn’t in a home network now, and phones are linked only there.') // prettier-ignore
        await link?.close()
        const session = await openLinking({
          ...{ owner, host, identity, clock },
          at: {
            home,
            door: {
              home: home.map((address) => `${address}:${port}`),
              outside: outside && `${outside.host}:${outside.port}`,
            },
          },
          onOver() {
            forgetKnownSecret(session.code.secret)
            if (link === session) link = null
          },
        })
        registerKnownSecret(session.code.secret)
        link = session
        const until = session.look()!.until
        return { id: session.id, code: JSON.stringify(session.code), until }
      }),
    confirmLink(owner: string, asked: { id: string; number: string }) {
      const session = mine(owner)
      if (session?.id !== asked.id)
        throw new HttpError(409, 'conflict', 'This code is no longer valid. Make a new one.')
      session.confirm(asked.number, (phone) =>
        change((sqlite) => addPhone(sqlite, phone, new Date(clock()).toISOString())),
      )
    },
    endLink: (owner: string) => mine(owner)?.end(),
  }
}
