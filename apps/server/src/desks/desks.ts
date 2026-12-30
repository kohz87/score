import { connect } from 'node:net'
import { cleanUpLocal } from '../runtimes/score/sandbox/local-cleanup.ts'
import { createEnder, type LocalProcess } from '../runtimes/score/sandbox/local-ending.ts'
import { inTime, waited } from '../runtimes/score/sandbox/docker-client.ts'
import type { Clock } from '../runtimes/score/types.ts'
import { startBox, type Box, type BoxDeps } from './box/start.ts'
import type { DeskUnits } from './box/desk-units.ts'
import {
  deskPlace,
  forgetProfile,
  prepareDesk,
  showProxy,
  rootOf,
  takeSockets,
  type DeskPlace,
  type HeldSockets,
} from './desk-folder.ts'
import type { DeskReady } from './desk-probe.ts'
import type { DeskStore } from './desk-store.ts'
import {
  DeskError,
  DESKTOP_BROKE,
  SHARED_DESK,
  type DeskId,
  type DeskPaths,
  type Desks,
  type DeskWhy,
  type ScreenKind,
} from './types.ts'

// The desks that run: one box each, a few at once, off when nobody uses them, and the truth about what is left of them. A
// started box has a row until its processes are known to be gone, and the rows are what is counted.

export const DESKS_MAX = 3
export const IDLE_MS = 15 * 60_000
const START_MS = 20_000
/** For the browser to store what it has; then it is killed. */
const QUIET_END_MS = 5000
/** For a box whose line broke to say how it ended. */
const REASON_MS = 1000
const CRASHES = { max: 3, within: 10 * 60_000 }

const STOPPED = 'The screen was stopped before it was on.'
const WAITS = 'Three screens are already on. This one waits.'
const LEFT =
  'The last start of this screen may still be running. Score goes on trying to end it, and starts no second one.'
const LOOKING = 'Score is still looking at what an earlier start left.'
const CLOSED = 'Score is closing.'
/** For the agent, too: its turn may still have the tools of a moment ago. */
export const TURNED_OFF = 'A person turned this screen off. Go on without it.'
const SHARED_WAITS =
  'The shared browser is off until you have agreed that Chrome runs there without its own sandbox.'

/** Why the shared browser is off when the person hasn't turned it on. */
export const SHARED_OFF = 'The shared browser is off. A person has to turn it on in Score first.'

export interface DesksDeps extends Omit<BoxDeps, 'store' | 'units'> {
  store: DeskStore
  units: Omit<DeskUnits, 'test'>
  /** Holds `desks/`. Not in Score's home. */
  base(): string
  /** The agent's kind of screen, asked at each start; null: a person turned it off, and none starts. Left out: a browser. The shared desk is always one. */
  kindOf?(id: DeskId): ScreenKind | null
  /** Puts the program that operates a desktop into this folder and says its path. Left out: that of `desktop`. */
  giveDriver?(folder: string): Promise<string>
  /** What `probeDesk`, or `probeDesktop`, said last. */
  probed(kind: ScreenKind): DeskReady
  /** Question 5 of RT.R6-0: Chrome beside the person's sign-ins, without its own sandbox. */
  sharedAllowed(): boolean
  /** The person has turned it on, with the password. Left out: yes. */
  sharedOn?(): boolean
  /** A person has control, or a tool call runs. */
  inUse(id: DeskId): boolean
  /** Score's web proxy: it listens before the browser is there, and ends after it. */
  proxy: {
    listen(id: DeskId, socket: string, kind: ScreenKind): Promise<void>
    close(id: DeskId): Promise<void>
  }
  /** Tests: where the whole of a box is seen. Left out: as the kernel shows it. */
  rootOf?(box: LocalProcess): string
  /** `askToEnd`. */
  askToEnd(socket: string): void
  clock: Clock
}

export interface DeskKeeper extends Desks {
  /** Ends what an earlier server left. Until it is known what that is, no desk starts. */
  cleanUp(): Promise<void>
  /** Where the sockets of a running one are; null for any other. It starts nothing, and isn't a use. */
  pathsOf(id: DeskId): DeskPaths | null
  /** Those that are on now. */
  running(): DeskId[]
  /** What a person can do about one that can't start; null when waiting is all, or nothing is wrong. */
  whyNot(id: DeskId): DeskWhy | null
  /** Its line broke (null), or `why`: it goes off, and that counts as a crash. Nothing for one that is off or was stopped. */
  lost(id: DeskId, why: string | null): Promise<void>
  /** Why the last one ended, when nobody had stopped it; null while it is on, or when nothing went wrong. */
  endedBecause(id: DeskId): Promise<string | null>
  /** The person wants it once more, after three crashes. */
  tryAgain(id: DeskId): void
  /** "Forget this browser". Throws `DeskError` while it isn't off. */
  forget(id: DeskId): Promise<void>
}

/** One connection to the box's `end.sock` is the whole question. */
export function askToEnd(socket: string): void {
  const line = connect(socket)
  line.on('error', () => undefined)
  line.on('connect', () => line.destroy())
}

interface Desk {
  id: DeskId
  /** `waiters`: when all of them have gone, it is stopped. */
  start: { on: Promise<DeskPaths>; abort: AbortController; waiters: number } | null
  /** It waits for one of the others to go off. */
  waits: boolean
  on: { box: Box; place: DeskPlace; off: AbortController; sockets: HeldSockets } | null
  ending: Promise<void> | null
  lastUsed: number
  crashes: number[]
  /** Of its last end, when it was a crash. */
  why: string | null
  /** It just broke, and its box may still say why. */
  learns: Promise<void> | null
  broken: string | null
}

const sentence = (error: unknown) =>
  error instanceof DeskError ? error.message : 'The screen couldn’t be started.'

/** What `work` says, or a `DeskError` as soon as the signal ends the wait. The work itself goes on. */
function unless<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new DeskError(STOPPED))
    if (signal.aborted) stop()
    signal.addEventListener('abort', stop, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

export function createDesks(deps: DesksDeps): DeskKeeper {
  const { store, clock } = deps
  const desks = new Map<DeskId, Desk>()
  const closing = new AbortController()
  let listed = false
  /** Desks that may start and have no row yet. */
  const reserved = new Set<DeskId>()
  const queue: { go(): void }[] = []

  const running = () => new Set([...reserved, ...store.open().map((row) => row.desk)]).size
  const next = () => {
    while (queue.length > 0 && running() < DESKS_MAX) queue.shift()!.go()
  }
  const seenGone = (id: string) => {
    store.gone(id)
    next()
  }
  const ender = createEnder(deps, seenGone)
  const rowsOf = (id: DeskId) => store.open().filter((row) => row.desk === id)

  const kindOf = (id: DeskId): ScreenKind | null =>
    id === SHARED_DESK || !deps.kindOf ? 'browser' : deps.kindOf(id)
  const placeOf = (id: DeskId, kind?: ScreenKind) =>
    deskPlace(deps.base(), id, deps.forbidden, kind)
  function deskOf(id: DeskId): Desk {
    const found = desks.get(id)
    if (found) return found
    placeOf(id)
    const desk: Desk = {
      ...{ id, start: null, waits: false, on: null, ending: null },
      ...{ lastUsed: 0, crashes: [], why: null, learns: null, broken: null },
    }
    desks.set(id, desk)
    return desk
  }

  /** Why it can't start now, though nothing of it runs that this server knows. */
  function refusal(id: DeskId): string | null {
    if (closing.signal.aborted) return CLOSED
    const broken = desks.get(id)?.broken
    if (broken) return broken
    const kind = kindOf(id)
    if (kind === null) return TURNED_OFF
    const { ready, reason } = deps.probed(kind)
    if (!ready) return reason
    if (id === SHARED_DESK && !deps.sharedAllowed()) return SHARED_WAITS
    if (id === SHARED_DESK && deps.sharedOn?.() === false) return SHARED_OFF
    if (!listed) return LOOKING
    return rowsOf(id).length > 0 ? LEFT : null
  }

  async function room(desk: Desk, signal: AbortSignal): Promise<void> {
    if (queue.length === 0 && running() < DESKS_MAX) return void reserved.add(desk.id)
    const { promise, resolve } = Promise.withResolvers<void>()
    const entry = { go: () => (reserved.add(desk.id), resolve()) }
    queue.push(entry)
    desk.waits = true
    try {
      await unless(signal, promise)
    } finally {
      desk.waits = false
      if (queue.includes(entry)) queue.splice(queue.indexOf(entry), 1)
    }
  }

  /** Sees that nothing of it is left. When that takes too long the row stays open, and it goes on trying. */
  async function finish({ id }: Desk, box: Box, sockets?: HeldSockets): Promise<void> {
    await ender.end(box.target)
    box.release()
    sockets?.close()
    await deps.proxy.close(id).catch(() => undefined)
  }

  function crashed(desk: Desk, why: string): void {
    const now = clock.now()
    desk.why = why
    desk.crashes = [...desk.crashes.filter((at) => now - at < CRASHES.within), now]
    if (desk.crashes.length >= CRASHES.max)
      desk.broken = `${why} That was the third time in ten minutes. Press “Try again” to start it once more.`
  }

  async function begin(desk: Desk, signal: AbortSignal): Promise<DeskPaths> {
    const { id } = desk
    try {
      await room(desk, signal)
      const kind = kindOf(id)
      // While it waited for its place.
      if (kind === null) throw new DeskError(TURNED_OFF)
      const place = placeOf(id, kind)
      prepareDesk(deps.base(), place)
      let box: Box
      try {
        await deps.proxy.listen(id, place.paths.proxy, kind)
        showProxy(place)
        const { desktop, giveDriver } = deps
        const driver = kind === 'desktop' && giveDriver ? await giveDriver(place.program) : null
        if (signal.aborted) throw new DeskError(STOPPED)
        const parts = driver && desktop ? { ...deps, desktop: { ...desktop, driver } } : deps
        box = startBox(id, place, parts, kind)
      } catch (error) {
        await deps.proxy.close(id).catch(() => undefined)
        throw error
      }
      const timer = new AbortController()
      let sockets: HeldSockets
      try {
        const why = Promise.race([
          box.ready.then(() => null),
          box.ended,
          waited(clock, START_MS, timer.signal).then(() => 'The screen didn’t come up in time.'),
        ])
        const reason = await unless(signal, why)
        if (reason !== null) throw new DeskError(reason)
        sockets = takeSockets(place, (deps.rootOf ?? rootOf)(box.target))
      } catch (error) {
        if (!signal.aborted) crashed(desk, sentence(error))
        await finish(desk, box)
        throw error
      } finally {
        timer.abort()
      }
      desk.lastUsed = clock.now()
      desk.why = null
      desk.on = { box, place, off: new AbortController(), sockets }
      void attend(desk, desk.on)
      return place.paths
    } catch (error) {
      throw new DeskError(sentence(error), { cause: error })
    } finally {
      reserved.delete(id)
      next()
    }
  }

  /** Stays with it until it ends by itself or isn't used any more. */
  async function attend(desk: Desk, on: NonNullable<Desk['on']>): Promise<void> {
    const { signal } = on.off
    void on.box.ended.then((why) => {
      if (desk.on !== on) return
      crashed(desk, why)
      turnOff(desk, false)
    })
    for (;;) {
      if (deps.inUse(desk.id)) desk.lastUsed = clock.now()
      const left = desk.lastUsed + IDLE_MS - clock.now()
      if (left <= 0) return void turnOff(desk, true)
      if (!(await waited(clock, left, signal))) return
    }
  }

  function turnOff(desk: Desk, quietly: boolean, first?: Promise<void>): Promise<void> {
    const { on } = desk
    if (on === null) return desk.ending ?? Promise.resolve()
    desk.on = null
    on.off.abort()
    const end = async () => {
      // Ended by Score, a box says only that.
      await first
      if (quietly) {
        deps.askToEnd(on.place.end)
        await inTime(clock, on.box.ended, QUIET_END_MS)
      }
      await finish(desk, on.box, on.sockets)
    }
    desk.ending = end().finally(() => void (desk.ending = null))
    return desk.ending
  }

  async function stop(id: DeskId): Promise<'gone' | 'unconfirmed'> {
    // All that this can mean: a start that is stopped before its row makes none any more.
    const started = new Set(rowsOf(id).map((row) => row.id))
    const desk = desks.get(id)
    if (desk?.start) {
      desk.start.abort.abort()
      await desk.start.on.catch(() => undefined)
    }
    if (desk) {
      desk.why = null
      await turnOff(desk, true)
    }
    return store.open().some((row) => started.has(row.id)) ? 'unconfirmed' : 'gone'
  }

  return {
    state(id) {
      const desk = desks.get(id)
      if (desk?.on) return { state: 'running', reason: null }
      if (desk?.start) return { state: 'starting', reason: desk.waits ? WAITS : null }
      if (desk?.ending) return { state: 'off', reason: 'It is just ending.' }
      const reason = refusal(id)
      return { state: reason === null ? 'off' : 'unavailable', reason }
    },

    async open(id, signal) {
      const desk = deskOf(id)
      for (;;) {
        if (signal.aborted) throw new DeskError(STOPPED)
        if (desk.on) {
          desk.lastUsed = clock.now()
          return desk.on.place.paths
        }
        // One that ends, or a start that was given up: afterwards it can start anew.
        const over = desk.ending ?? (desk.start?.abort.signal.aborted ? desk.start.on : null)
        if (over) {
          await unless(signal, over.then(() => undefined, () => undefined)) // prettier-ignore
          continue
        }
        if (desk.start === null) {
          const reason = refusal(id)
          if (reason !== null) throw new DeskError(reason)
          const abort = new AbortController()
          const on = begin(desk, abort.signal).finally(() => void (desk.start = null))
          desk.start = { on, abort, waiters: 0 }
        }
        const { start } = desk
        start.waiters += 1
        try {
          return await unless(signal, start.on)
        } finally {
          start.waiters -= 1
          if (start.waiters === 0) start.abort.abort()
        }
      }
    },

    pathsOf: (id) => desks.get(id)?.on?.place.paths ?? null,
    running: () => [...desks.values()].filter(({ on }) => on !== null).map(({ id }) => id),
    whyNot(id) {
      const reason = refusal(id)
      if (reason === null || reason === CLOSED) return null
      if (desks.get(id)?.broken) return 'failed'
      if (reason === SHARED_OFF || reason === TURNED_OFF) return 'switched_off'
      return deps.probed(kindOf(id) ?? 'browser').ready ? null : 'not_ready'
    },

    async lost(id, why) {
      const desk = desks.get(id)
      if (!desk?.on) return
      if (why !== null) crashed(desk, why)
      else
        desk.learns = inTime(clock, desk.on.box.ended, REASON_MS)
          .then((own) => crashed(desk, own ?? DESKTOP_BROKE))
          .finally(() => (desk.learns = null))
      await turnOff(desk, false, desk.learns ?? undefined)
    },
    async endedBecause(id) {
      await desks.get(id)?.learns
      return desks.get(id)?.why ?? null
    },
    used(id) {
      const desk = desks.get(id)
      if (desk?.on) desk.lastUsed = clock.now()
    },
    stop,

    async cleanUp() {
      const left = await cleanUpLocal({
        ...deps,
        store: {
          open: () =>
            store.open().map(({ desk, ...row }) => ({ ...row, runId: desk, agentId: desk })),
          gone: seenGone,
        },
        signal: closing.signal,
      })
      // Asked again at every start: systemd may answer later.
      const look = async () => {
        while (!left.listed() && (await waited(clock, 1000, closing.signal)));
        listed = left.listed()
      }
      if (left.listed()) listed = true
      else void look()
    },
    tryAgain(id) {
      const desk = desks.get(id)
      if (desk) Object.assign(desk, { broken: null, why: null, crashes: [] })
    },
    async forget(id) {
      const desk = deskOf(id)
      await desk.ending
      if (desk.on || desk.start || rowsOf(id).length > 0)
        throw new DeskError('Turn the browser off first.')
      forgetProfile(placeOf(id))
    },
    async close() {
      closing.abort()
      await Promise.all([...desks.keys()].map(stop))
      ender.close()
    },
  }
}
