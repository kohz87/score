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
import type { DeskUnits } from '../desks/box/desk-units.ts'
import type { Clock } from '../runtimes/score/types.ts'
import { siteOfApp } from './address.ts'
import { appConfinement, DATA_BROKEN, DATABASE_ENDED, databasePort, NOT_PREPARED, planOf, PREPARE_MS, type BoxDatabase } from './box.ts' // prettier-ignore
import { answers, listenForApp } from './lines.ts'
import { diskShortOf, watchDisk, type AppDisk } from './disk-watch.ts'
import { shortOf, watchMemory, type AppMemory, type MemoryEnd } from './memory.ts'
import { packageLayers } from './packages.ts'
import { databasePlace, databasesKept, databaseUsers, forgetAppPlace, forgetAppPlaces, forgetDatabase, makeAppPlace, type AppPlace } from './place.ts' // prettier-ignore
import { POSTGRES_INSTALL, type Postgres } from './postgres.ts'
import type { createAppRuns } from './store.ts'
import {
  AppError,
  AppFailed,
  AppWaits,
  type AppStart,
  type RunningApp,
  type WorkApps,
} from './types.ts'

// The apps that run for agents (decision 250). Each belongs to one turn, which ends it. A started box has a row until its
// processes are known to be gone, so that a server that starts anew ends what an earlier one left.

export const APP_START_MS = 120_000
const ASK_EVERY_MS = 500
export const APPS_MAX = 3
const LAST_LINES = 6
/** Of a command before the app: what it says is what the agent repairs. */
const FAULT_LINES = 30
/** To make an empty database and start it. */
const DATABASE_MS = 90_000

const CLOSED = 'Score is closing.'
const LOOKING = 'Score is still looking at what an earlier start left. Try again in a moment.'
const BUSY = `${APPS_MAX} apps already run for agents on this computer. Try again when one is done.`
const STOPPED = 'The app was stopped before it was there.'
const NOT_BEGUN = 'The place for the app couldn’t be made.'
const NO_POSTGRES = `This app needs PostgreSQL, which isn’t on this computer. The person has to run: ${POSTGRES_INSTALL}`
const DATA_USED = 'Another app of this goal still uses its database. Try again in a moment.'
const BROKEN_DATA =
  'The app didn’t start: the data in this goal’s database can’t be used. They are damaged, or another version of PostgreSQL made them. Open the page again with “new_data”: true, which begins with an empty database.'
const OLD_BWRAP =
  'The packages of the project can’t be shown to the app: bwrap on this computer is older than 0.11.'
const NO_MEMORY =
  'It needed more memory than an app may have on this computer, so the system ended it.'
const NOT_ENOUGH =
  'The apps and screens of agents needed more memory together than there is, so the system ended this one.'
const LOUD = 'It wrote more than Score can read, so Score stopped it.'

export interface AppKeeperDeps extends Omit<BoxDeps, 'runs' | 'units'> {
  units: Pick<DeskUnits, 'test' | 'ready' | 'wrap' | 'nameOf' | 'list' | 'kill'>
  runs: ReturnType<typeof createAppRuns>
  /** The folder of all desks. */
  desks(): string
  /** The person's values for it, opened. */
  valuesOf(setting: AppStart['setting']): Record<string, string>
  unready(): string | null
  postgres(): Postgres | null
  disk: AppDisk
  memory: AppMemory
  /** What one app may take, in GB. */
  shareGb: number
  clock: Clock
  onError(this: void, error: unknown): void
}

export function createWorkApps(deps: AppKeeperDeps): WorkApps {
  const { clock, runs } = deps
  const closing = new AbortController()
  const ender = createEnder(deps, (id) => runs.gone(id))
  const running = new Set<Promise<unknown> | RunningApp>()
  let listed = false
  /** The apps that run or are being ended, by their place, each with the goal whose database it has. */
  const live = new Map<string, string | null>()
  const inUse = (goalId: string): boolean => [...live.values()].includes(goalId)
  /** Not known to be gone, though everything was tried. */
  const isLeft = (id: string): boolean => runs.open().some(({ runId }) => runId === id)

  const unready = () =>
    closing.signal.aborted ? CLOSED : listed ? deps.unready() : (deps.unready() ?? LOOKING)

  async function begin(asked: AppStart, given: AbortSignal): Promise<RunningApp> {
    const { setting, copy, goalId } = asked
    const signal = AbortSignal.any([given, closing.signal])
    const split = splitCommand(setting.command)
    if (!split.ok) throw new AppError(split.reason)
    const site = siteOfApp(setting.address)
    if (site === null) throw new AppError('The app’s address can’t be used. A person has to change it.') // prettier-ignore
    const prepare = setting.prepare.map(({ command: text, onlyNew }) => {
      const words = splitCommand(text)
      if (!words.ok) throw new AppError(words.reason)
      return { argv: words.argv, text, onlyNew }
    })
    const postgres = setting.database === null ? null : deps.postgres()
    if (setting.database !== null && postgres === null) throw new AppError(NO_POSTGRES)
    const full = diskShortOf(await deps.disk.free(copy))
    if (full)
      throw new AppWaits(
        `This computer has ${full.freeGb} GB of free disk space. The app may start when ${full.needsGb} GB are free. A person has to make room.`,
        `Waits for disk space: ${full.freeGb} GB are free, the app needs ${full.needsGb} GB. Make room, then it goes on by itself`,
      )
    // The limits hold now, not only when Score started; if not, `startProgram` refuses.
    await deps.units.test()
    // Counted with those that begin at this moment, this one too.
    const starting = [...running].filter((one) => one instanceof Promise).length
    const short = shortOf(deps.memory, deps.shareGb, starting)
    if (short)
      throw new AppWaits(
        `This computer has ${short.freeGb} GB of free memory. The app may start when ${short.needsGb} GB are free, for other programs need some too.`,
        `Waits for memory: ${short.freeGb} GB are free, the app needs ${short.needsGb} GB`,
      )
    if (postgres && inUse(goalId)) throw new AppError(DATA_USED)
    let place: AppPlace
    try {
      place = makeAppPlace(deps.desks())
    } catch (error) {
      if (error instanceof AppError) throw error
      deps.onError(error)
      throw new AppError(NOT_BEGUN)
    }
    // Before anything is waited for: a second start sees it.
    live.set(place.id, postgres ? goalId : null)
    const lines = await listenForApp(place.socket).catch(async (error: unknown) => {
      deps.onError(error)
      live.delete(place.id)
      await forgetAppPlace(place)
      throw new AppError(NOT_BEGUN)
    })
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
        live.delete(place.id)
        // What isn't known to be gone could still write there. The next start of Score deletes it.
        if (isLeft(place.id)) return
        await forgetAppPlace(place)
      })())
    /** What Score says it stopped is stopped, whoever still holds the app. */
    const fail = (why: string) => {
      gone ??= why
      over.abort()
      void end().catch(deps.onError)
    }
    const port = Number(new URL(site).port || 80)
    let values: Record<string, string>
    /** What is taken out of its words. */
    let hidden: Record<string, string>
    /** Whose limit of memory ended it. */
    const memory: { end: MemoryEnd | null } = { end: null }
    /** Where it can write on the disk. */
    const folders = [copy]
    try {
      signal.throwIfAborted()
      values = hidden = deps.valuesOf(setting)
      let database: BoxDatabase | null = null
      if (postgres && setting.database !== null) {
        const { folder, password } = databasePlace(deps.desks(), goalId, place.id, isLeft)
        folders.push(folder)
        const variable = setting.database
        const address = `postgresql://score:${password}@127.0.0.1:${databasePort(port)}/app`
        values = { ...values, [variable]: address }
        hidden = { password, ...values }
        const boot = deps.processes.bootId() ?? place.id
        database = { postgres, folder, boot, variable, fresh: asked.newData ?? false }
      }
      const layers = packageLayers(setting.folder, copy)
      const plan = { copy, ...place, argv: split.argv, port, layers, prepare, database }
      box = startProgram(planOf(place.id, plan, values), deps, appConfinement(plan, deps.node))
    } catch (error) {
      await end()
      if (error instanceof ProgramError) throw new AppError(error.message)
      throw error
    }
    hear(said, box, hidden, null, createPace(clock), () => fail(LOUD))
    let broken = false
    void box.ended.then((code) => {
      broken = code === DATA_BROKEN && memory.end === null
      fail(
        code === NOT_PREPARED
          ? 'What runs before it didn’t work.'
          : code === DATABASE_ENDED
            ? 'Its database ended.'
            : code === DATA_BROKEN
              ? BROKEN_DATA
              : `The app ended${code === null ? '' : ` with ${code}`}.`,
      )
    })
    const pid = box.target.processes[0]!.pid
    void watchMemory({
      ...{ memory: deps.memory, clock, signal: over.signal, pid },
      unit: deps.units.nameOf(box.target.id),
      stop(end) {
        memory.end = end
        fail(end === 'own' ? NO_MEMORY : NOT_ENOUGH)
      },
    }).catch(deps.onError)
    watchDisk({
      ...{ disk: deps.disk, clock, signal: over.signal, stop: fail, onError: deps.onError },
      ...{ folders, pid },
    })
    const way = { site, connect: () => (gone === null ? lines.take() : Promise.resolve(null)) }
    const { host } = new URL(site)
    const until = AbortSignal.any([signal, over.signal])
    // The first line comes when the app itself is started; before it the box has its own limits.
    let last =
      clock.now() + APP_START_MS + prepare.length * PREPARE_MS + (postgres ? DATABASE_MS : 0)
    let called = false
    const take = async (signal: AbortSignal) => {
      const line = await lines.take(signal)
      if (line && !called) last = clock.now() + APP_START_MS
      called ||= line !== null
      return line
    }
    while (!until.aborted && clock.now() < last) {
      if (await answers(take, host, until)) return { way, gone: () => gone, end }
      await waited(clock, ASK_EVERY_MS, until)
    }
    const why = gone ?? `Nothing answered at ${site} after ${APP_START_MS / 1000} seconds.`
    const words = lastWords(said.said, called ? LAST_LINES : FAULT_LINES)
    await end()
    if (signal.aborted) throw new AppError(STOPPED)
    if (words.includes('Unknown option --overlay-src')) throw new AppError(OLD_BWRAP)
    if (memory.end === 'together')
      throw new AppWaits(NOT_ENOUGH, 'Waits a minute: the apps needed too much memory together')
    // Not the app's fault, so it doesn't count to the goal's pause. With new data it can't be this any more.
    if (broken) throw new AppError([BROKEN_DATA, words].filter(Boolean).join('\n'))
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
    hasRoom: async (copy) =>
      shortOf(deps.memory, deps.shareGb) === null &&
      (copy === null || diskShortOf(await deps.disk.free(copy)) === null),
    needsPostgres: () => (deps.postgres() === null ? POSTGRES_INSTALL : null),
    async tidy(keeps) {
      // Until the clean-up is done, something of an earlier server could still use one.
      if (!listed) return
      const desks = deps.desks()
      for (const goalId of databasesKept(desks))
        if (!keeps(goalId) && !inUse(goalId) && !databaseUsers(desks, goalId).some(isLeft))
          await forgetDatabase(desks, goalId).catch(deps.onError)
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

/** The end of what it wrote, without the person's values and without keys. */
function lastWords({ text, values }: Said, many: number): string {
  const lines = redact(withoutMcpSecrets(text, values))
    // eslint-disable-next-line no-control-regex -- colours of a terminal
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  return lines
    .slice(-many)
    .join('\n')
    .slice(-250 * many)
}
