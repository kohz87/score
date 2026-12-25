import { McpError } from '../net/mcp-client.ts'
import { waited, inTime } from '../runtimes/score/sandbox/docker-client.ts'
import { cleanUpLocal } from '../runtimes/score/sandbox/local-cleanup.ts'
import { createEnder } from '../runtimes/score/sandbox/local-ending.ts'
import { startProgram, type ProgramBox } from './box-start.ts'
import type { KeeperDeps, ProgramKeeper } from './keeper-types.ts'
import { createLine, type Line } from './line.ts'
import { createPace } from './pace.ts'
import { preparePlace, programPlace } from './place.ts'
import { hear, NOTHING_SAID, toHide, type Said } from './said.ts'
import { programRow } from './store.ts'
import { ProgramError } from './types.ts'

// The programs that run: one process for each connector, started when a tool of it is needed, and only as a person approved
// it. A started box has a row until its processes are known to be gone; while there is a row, no second one starts.

export const RUNNING_MAX = 6
export const IDLE_MS = 10 * 60_000
export const START_MS = 30_000
/** For a program to store what it has once its input ends; then it is killed. */
export const QUIET_END_MS = 2000
export const CRASHES = { max: 3, within: 10 * 60_000 }

const GONE = 'This connector is gone.'
const CLOSED = 'Score is closing.'
const LOOKING = 'Score is still looking at what an earlier start left. Try again in a moment.'
const LEFT =
  'Its last start may still be running. Score goes on trying to end it, and starts no second one.'
const BUSY = `${RUNNING_MAX} connectors are already working on this computer. Try again when one is done.`
export const APPROVE = 'A person has to approve this program on the Connectors page first.'
const CHANGED = 'This program was changed meanwhile. Try again.'
const TOOL_CHANGED = 'This tool changed. Look at the tools again.'
const FULL =
  'It filled its own folder (1 GB) or this computer’s disk, so Score stopped it. Remove the connector and add it again to empty its folder.'

const TOO_LARGE =
  'What came is more than 1 GB, or this computer’s disk is nearly full, so Score stopped it and deleted it.'
const TOO_LOUD = 'It wrote more than Score can read, so Score stopped it.'

interface Running {
  digest: string
  box: ProgramBox
  line: Line
  /** Its values, for whatever it still says. */
  hidden: readonly string[]
  off: AbortController
  busy: number
  lastUsed: number
}
interface One {
  id: string
  start: Promise<void> | null
  /** It got one of the places (`room`), and has it until its start is over. */
  placed: boolean
  /** Something of it was asked to stop: a start that isn't over yet makes nothing any more. */
  stops: number
  /** Ends the wait of what is starting now. */
  cut: (() => void) | null
  on: Running | null
  ending: Promise<void> | null
  crashes: number[]
  problem: string | null
  broken: boolean
  said: Said
}

export function createKeeper(deps: KeeperDeps): ProgramKeeper {
  const { db, runs, clock, proxy } = deps
  const all = new Map<string, One>()
  const closing = new AbortController()
  let listed = false
  const ender = createEnder(deps, (id) => runs.gone(id))

  function oneOf(id: string): One {
    let one = all.get(id)
    if (!one) {
      one = {
        ...{
          id,
          start: null,
          placed: false,
          stops: 0,
          cut: null,
          on: null,
          ending: null,
          crashes: [],
        },
        ...{ problem: null, broken: false, said: NOTHING_SAID },
      }
      all.set(id, one)
    }
    return one
  }
  const rowOf = (id: string) => db.read((sqlite) => programRow(sqlite, id))
  const isLeft = (id: string) => runs.open().some(({ runId }) => runId === id)

  /** Why nothing of it may start now. */
  function refusal(id: string): string | null {
    if (closing.signal.aborted) return CLOSED
    if (!listed) return LOOKING
    return deps.unready() ?? (isLeft(id) ? LEFT : null)
  }
  /** Sees that nothing of it is left. When that takes too long its row stays, and it goes on trying. */
  async function finish(id: string, box: ProgramBox): Promise<void> {
    await ender.end(box.target)
    box.release()
    await proxy.close(id).catch(() => undefined)
  }
  function crashed(one: One, why: string): void {
    const now = clock.now()
    one.crashes = [...one.crashes.filter((at) => now - at < CRASHES.within), now]
    one.broken = one.crashes.length >= CRASHES.max
    one.problem = one.broken
      ? `${why} That was the third time in ten minutes, so Score doesn’t start it by itself. Press Test to try once more.`
      : why
  }

  /** A place for one more: the one that has been quiet the longest makes it. Whoever has none yet takes none from others. */
  async function room(one: One): Promise<void> {
    const taken = () => [...all.values()].filter(({ on, placed, ending }) => on || placed || ending)
    while (taken().length >= RUNNING_MAX) {
      const quiet = taken().filter(({ on }) => on?.busy === 0)
      const [oldest] = quiet.sort((a, b) => a.on!.lastUsed - b.on!.lastUsed)
      const ending = oldest ? turnOff(oldest, true) : taken().find((other) => other.ending)?.ending
      if (!ending) throw new ProgramError(BUSY)
      await ending
    }
    one.placed = true
  }
  /** Ends when the folder or the disk is full; false: `signal` came first. */
  async function fills(folder: string, signal: AbortSignal): Promise<boolean> {
    const nothing = Buffer.alloc(0)
    await deps.guard.around(folder, signal, async (until) => {
      await new Promise<void>((resolve) => {
        if (until.aborted) resolve()
        else until.addEventListener('abort', () => resolve(), { once: true })
      })
      return { kind: 'stopped', out: nothing, err: nothing, cut: true }
    })
    return !signal.aborted
  }

  async function begin(one: One): Promise<void> {
    const { id, stops } = one
    const mayGoOn = () => {
      if (closing.signal.aborted) throw new ProgramError(CLOSED)
      if (one.stops !== stops) throw new ProgramError(CHANGED)
    }
    if (one.broken) throw new ProgramError(one.problem!)
    const why = refusal(id)
    if (why !== null) throw new ProgramError(why)
    const row = rowOf(id)
    if (!row) throw new ProgramError(GONE)
    if (!row.approved) throw new ProgramError(APPROVE)
    await room(one)
    mayGoOn()
    const place = programPlace(row.base, id)
    preparePlace(row.base, place)
    const internet = row.network === 'internet'
    let box: ProgramBox
    let values: Readonly<Record<string, string>>
    try {
      if (internet) await proxy.listen(id, place.socket)
      const starts = await deps.checked(row)
      // Read again: from here to the start nothing is awaited.
      const now = rowOf(id)
      mayGoOn()
      if (!now?.approved || now.digest !== row.digest) throw new ProgramError(CHANGED)
      values = starts.values
      box = startProgram({ ...starts, id, place, own: place.own, internet }, deps)
    } catch (error) {
      await proxy.close(id).catch(() => undefined)
      if (error instanceof ProgramError && one.stops === stops) one.problem = error.message
      throw error
    }
    const off = new AbortController()
    const pace = createPace(clock)
    const line = createLine({
      ...{ clock, pace, say: (text) => box.say(text) },
      broke: (error) => {
        if (one.on?.line !== line) return
        crashed(one, error.message)
        void turnOff(one, false)
      },
    })
    hear(one, box, values, line, pace, () => line.flood())
    let full = false
    // From its first moment: a program can fill the disk before it says a word.
    void fills(place.own, off.signal).then((isFull) => {
      if (!isFull) return
      full = true
      if (one.on?.line !== line) return line.end()
      Object.assign(one, { problem: FULL, broken: true })
      void turnOff(one, false)
    })
    one.cut = () => line.end()
    // A program that ends ends the wait of everybody who asked it something.
    void box.ended.then(() => line.end())
    try {
      await line.greet(START_MS)
      const tools = await line.tools()
      mayGoOn()
      deps.listed(row, tools)
    } catch (error) {
      line.end()
      await finish(id, box)
      off.abort()
      if (full) {
        // Only a person can change that.
        Object.assign(one, { problem: FULL, broken: true })
        throw new ProgramError(FULL)
      }
      if (one.stops !== stops || closing.signal.aborted) throw new ProgramError(CHANGED)
      const wrong =
        error instanceof McpError && error.code !== 'program'
          ? error.message
          : 'The program ended before it answered.'
      crashed(one, wrong)
      throw new ProgramError(one.problem!)
    }
    one.problem = null
    const on = { digest: row.digest, box, line, hidden: toHide(values), off }
    one.on = { ...on, busy: 0, lastUsed: clock.now() }
    void attend(one, one.on)
  }

  /** Stays with it until it ends by itself or isn't used any more. */
  async function attend(one: One, on: Running): Promise<void> {
    const { signal } = on.off
    void on.box.ended.then(() => {
      if (one.on !== on) return
      crashed(one, 'The program ended by itself.')
      void turnOff(one, false)
    })
    for (;;) {
      if (on.busy > 0) on.lastUsed = clock.now()
      const left = on.lastUsed + IDLE_MS - clock.now()
      if (left <= 0) return void turnOff(one, true)
      if (!(await waited(clock, left, signal))) return
    }
  }

  function turnOff(one: One, quietly: boolean): Promise<void> {
    const { on } = one
    if (on === null) return one.ending ?? Promise.resolve()
    one.on = null
    const end = async () => {
      if (quietly) {
        on.box.say(null)
        await inTime(clock, on.box.ended, QUIET_END_MS)
      }
      on.line.end()
      await finish(one.id, on.box)
      on.off.abort()
    }
    one.ending = end().finally(() => void (one.ending = null))
    return one.ending
  }

  /** Later in this very turn: by then it is known as a start, and counted as one. */
  const started = (one: One, work: () => Promise<void>): Promise<void> =>
    Promise.resolve()
      .then(work)
      .finally(() => Object.assign(one, { start: null, cut: null, placed: false }))

  /** The running program, as it is approved now. */
  async function running(id: string, signal: AbortSignal): Promise<Running> {
    const one = oneOf(id)
    for (;;) {
      signal.throwIfAborted()
      if (one.on) {
        const row = rowOf(id)
        if (row?.approved && row.digest === one.on.digest) return one.on
        await turnOff(one, true)
      } else if (one.ending) await one.ending
      else {
        one.start ??= started(one, () => begin(one))
        const stopped = Promise.withResolvers<never>()
        const stop = () => stopped.reject(signal.reason as Error)
        signal.addEventListener('abort', stop, { once: true })
        try {
          await Promise.race([one.start, stopped.promise])
        } finally {
          signal.removeEventListener('abort', stop)
        }
      }
    }
  }

  async function stop(id: string): Promise<boolean> {
    const one = oneOf(id)
    one.stops += 1
    one.cut?.()
    // What still starts sees that and ends itself.
    while (one.start || one.on || one.ending) {
      if (one.on) await turnOff(one, true)
      else await (one.start ?? one.ending)?.catch(() => undefined)
    }
    return !isLeft(id)
  }

  return {
    async call(id, tool, may, signal, ask) {
      let on: Running
      try {
        on = await running(id, signal)
      } catch (error) {
        if (error instanceof McpError) throw error
        return { kind: 'failed', code: 'stopped', maybeDone: false, hidden: [] }
      }
      if (!may()) throw new ProgramError(TOOL_CHANGED)
      on.busy += 1
      try {
        return { ...(await on.line.call(tool, signal, ask)), hidden: on.hidden }
      } finally {
        on.busy -= 1
        on.lastUsed = clock.now()
      }
    },
    async list(id, signal) {
      const before = oneOf(id).on
      const on = await running(id, signal)
      // A start has just asked.
      if (on !== before) return
      on.busy += 1
      try {
        const tools = await on.line.tools()
        const row = rowOf(id)
        if (row?.digest === on.digest) deps.listed(row, tools)
      } finally {
        on.busy -= 1
        on.lastUsed = clock.now()
      }
    },
    state(id) {
      const one = all.get(id)
      return {
        running: one?.on != null,
        problem: one?.problem ?? null,
        said: one?.said ?? NOTHING_SAID,
      }
    },
    tryAgain(id) {
      Object.assign(oneOf(id), { broken: false, crashes: [], problem: null })
    },
    forgetSaid: (id) => void (oneOf(id).said = NOTHING_SAID),
    stop,
    async alone(plan, ms, signal) {
      const one = oneOf(plan.id)
      if (one.start) throw new ProgramError(CHANGED)
      const timer = new AbortController()
      let answer: { code: number | null; said: string } | null = null
      const run = async () => {
        const why = refusal(plan.id)
        if (why !== null) throw new ProgramError(why)
        await room(one)
        let box: ProgramBox | null = null
        try {
          if (plan.internet) await proxy.listen(plan.id, plan.place.socket)
          const until = AbortSignal.any([signal, closing.signal, timer.signal])
          if (until.aborted) throw new ProgramError(CHANGED)
          box = startProgram(plan, deps)
          const ended: { why?: string } = {}
          const end = (why: string) => {
            ended.why ??= why
            timer.abort()
          }
          hear(one, box, plan.values, null, createPace(clock), () => end(TOO_LOUD))
          void fills(plan.own, until).then((isFull) => isFull && end(TOO_LARGE))
          box.say(null)
          const late = waited(clock, ms, until).then(() => null)
          const code = await Promise.race([box.ended, late])
          if (ended.why !== undefined) throw new ProgramError(ended.why)
          answer = { code, said: one.said.text }
        } finally {
          timer.abort()
          if (box) await finish(plan.id, box)
          else await proxy.close(plan.id).catch(() => undefined)
        }
      }
      // As a start, so that nothing else of this connector begins beside it.
      one.cut = () => timer.abort()
      await (one.start = started(one, run))
      return answer!
    },
    async cleanUp() {
      const left = await cleanUpLocal({
        ...deps,
        store: {
          open: () => runs.open().map((row) => ({ ...row, agentId: row.runId })),
          gone: (id) => runs.gone(id),
        },
        signal: closing.signal,
      })
      if (left.listed()) return void (listed = true)
      // systemd may answer later.
      void (async () => {
        while (!left.listed() && (await waited(clock, 1000, closing.signal)));
        listed = left.listed()
      })()
    },
    async close() {
      closing.abort()
      await Promise.all([...all.keys()].map(stop))
      ender.close()
    },
  }
}
