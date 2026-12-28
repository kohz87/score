import { startProgram, type BoxDeps, type ProgramBox } from '../connector-programs/box-start.ts'
import { createPace } from '../connector-programs/pace.ts'
import { hear, NOTHING_SAID, type Said } from '../connector-programs/said.ts'
import { ProgramError } from '../connector-programs/types.ts'
import { splitCommand } from '../domain/orchestration/check-command.ts'
import { withoutMcpSecrets } from '../domain/mcp-servers/store.ts'
import { redact } from '../redact.ts'
import { waited } from '../runtimes/score/sandbox/docker-client.ts'
import { cleanUpLocal } from '../runtimes/score/sandbox/local-cleanup.ts'
import { createEnder, type LocalProcess } from '../runtimes/score/sandbox/local-ending.ts'
import type { DiskGuard } from '../runtimes/score/sandbox/disk-guard.ts'
import type { DeskUnits } from '../desks/box/desk-units.ts'
import type { Clock } from '../runtimes/score/types.ts'
import { siteOfApp } from './address.ts'
import { appConfinement, planOf } from './box.ts'
import { answers, listenForApp } from './lines.ts'
import { forgetAppPlace, forgetAppPlaces, makeAppPlace, type AppPlace } from './place.ts'
import type { createAppRuns } from './store.ts'
import { AppError, AppFailed, type AppStart, type RunningApp, type WorkApps } from './types.ts'

// The apps that run for agents (decision 250). Each belongs to one turn, which ends it. A started box has a row until its
// processes are known to be gone, so that a server that starts anew ends what an earlier one left.

export const APP_START_MS = 120_000
const ASK_EVERY_MS = 500
export const APPS_MAX = 3
const LAST_LINES = 6

const CLOSED = 'Score is closing.'
const LOOKING = 'Score is still looking at what an earlier start left. Try again in a moment.'
const BUSY = `${APPS_MAX} apps already run for agents on this computer. Try again when one is done.`
const STOPPED = 'The app was stopped before it was there.'
const NOT_BEGUN = 'The place for the app couldn’t be made.'
const FULL = 'It filled its own folder or this computer’s disk, so Score stopped it.'
const LOUD = 'It wrote more than Score can read, so Score stopped it.'

export interface AppKeeperDeps extends Omit<BoxDeps, 'runs' | 'units'> {
  units: Pick<DeskUnits, 'ready' | 'wrap' | 'nameOf' | 'list' | 'kill'>
  runs: ReturnType<typeof createAppRuns>
  /** The folder of all desks. */
  desks(): string
  /** The person's values for it, opened. */
  valuesOf(setting: AppStart['setting']): Record<string, string>
  unready(): string | null
  guard: DiskGuard
  clock: Clock
  onError(this: void, error: unknown): void
}

export function createWorkApps(deps: AppKeeperDeps): WorkApps {
  const { clock, runs, guard } = deps
  const closing = new AbortController()
  const ender = createEnder(deps, (id) => runs.gone(id))
  const running = new Set<Promise<unknown> | RunningApp>()
  let listed = false

  const unready = () =>
    closing.signal.aborted ? CLOSED : listed ? deps.unready() : (deps.unready() ?? LOOKING)

  async function begin(asked: AppStart, given: AbortSignal): Promise<RunningApp> {
    const { setting, copy } = asked
    const signal = AbortSignal.any([given, closing.signal])
    const split = splitCommand(setting.command)
    if (!split.ok) throw new AppError(split.reason)
    const site = siteOfApp(setting.address)
    if (site === null) throw new AppError('The app’s address can’t be used. A person has to change it.') // prettier-ignore
    let place: AppPlace
    try {
      place = makeAppPlace(deps.desks())
    } catch (error) {
      if (error instanceof AppError) throw error
      deps.onError(error)
      throw new AppError(NOT_BEGUN)
    }
    const lines = await listenForApp(place.socket).catch(async (error: unknown) => {
      deps.onError(error)
      await forgetAppPlace(place)
      throw new AppError(NOT_BEGUN)
    })
    const values = deps.valuesOf(setting)
    const over = new AbortController()
    const said: { said: Said } = { said: NOTHING_SAID }
    let gone: string | null = null
    let box: ProgramBox | null = null
    let ending: Promise<void> | null = null
    const end = () =>
      (ending ??= (async () => {
        gone ??= 'The app has ended.'
        over.abort()
        await lines.close()
        if (box) {
          await ender.end(box.target satisfies LocalProcess)
          box.release()
        }
        // What isn't known to be gone could still write there. The next start of Score deletes it.
        if (!runs.open().some(({ runId }) => runId === place.id)) await forgetAppPlace(place)
      })())
    const fail = (why: string) => {
      gone ??= why
      over.abort()
    }
    const plan = { copy, ...place, argv: split.argv, port: Number(new URL(site).port || 80) }
    try {
      signal.throwIfAborted()
      box = startProgram(planOf(place.id, plan, values), deps, appConfinement(plan, deps.node))
    } catch (error) {
      await end()
      if (error instanceof ProgramError) throw new AppError(error.message)
      throw error
    }
    hear(said, box, values, null, createPace(clock), () => fail(LOUD))
    void box.ended.then((code) => fail(`The app ended${code === null ? '' : ` with ${code}`}.`))
    // Its own folder, and the free space of the disk, which the copy is on too.
    void guard.around(place.own, over.signal, async (until) => {
      await aborted(until)
      if (!over.signal.aborted) fail(FULL)
      return { kind: 'stopped', out: Buffer.alloc(0), err: Buffer.alloc(0), cut: true }
    })
    const way = { site, connect: () => (gone === null ? lines.take() : Promise.resolve(null)) }
    const { host } = new URL(site)
    const until = AbortSignal.any([signal, over.signal])
    const from = clock.now()
    while (!until.aborted && clock.now() - from < APP_START_MS) {
      if (await answers(() => lines.take(), host, until)) return { way, gone: () => gone, end }
      await waited(clock, ASK_EVERY_MS, until)
    }
    const why = gone ?? `Nothing answered at ${site} after ${APP_START_MS / 1000} seconds.`
    const words = lastWords(said.said)
    await end()
    if (signal.aborted) throw new AppError(STOPPED)
    throw new AppFailed([`The app didn’t start. ${why}`, words].filter(Boolean).join('\n'))
  }

  return {
    unready,
    async start(asked, signal) {
      const why = unready()
      if (why !== null) throw new AppError(why)
      if (running.size >= APPS_MAX) throw new AppError(BUSY)
      const start = begin(asked, signal)
      running.add(start)
      try {
        const app = await start
        const mine: RunningApp = {
          ...app,
          end: () => app.end().finally(() => running.delete(mine)),
        }
        running.add(mine)
        return mine
      } finally {
        running.delete(start)
      }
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
      const done = async () => {
        if (runs.open().length === 0) await forgetAppPlaces(deps.desks())
        listed = true
      }
      if (left.listed()) return done()
      // systemd may answer later.
      void (async () => {
        while (!left.listed() && (await waited(clock, 1000, closing.signal)));
        if (left.listed()) await done()
      })().catch(deps.onError)
    },
    async close() {
      closing.abort()
      while (running.size > 0)
        await Promise.all(
          [...running].map((one) =>
            one instanceof Promise ? one.catch(() => undefined) : one.end(),
          ),
        )
      ender.close()
    },
  }
}

const aborted = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) resolve()
    else signal.addEventListener('abort', () => resolve(), { once: true })
  })

/** The end of what it wrote, without the person's values and without keys. */
function lastWords({ text, values }: Said): string {
  const lines = redact(withoutMcpSecrets(text, values))
    // eslint-disable-next-line no-control-regex -- colours of a terminal
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  return lines.slice(-LAST_LINES).join('\n').slice(-1500)
}
