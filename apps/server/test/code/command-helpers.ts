import type { CodeAsk, CodeCommand } from '@score/contract'
import { createAsks, type CodeAsks } from '../../src/code/asks.ts'
import { createCodeCommands, type CodeCommands } from '../../src/code/command.ts'
import { cleanUp } from '../../src/runtimes/score/sandbox/cleanup.ts'
import {
  createDockerSandbox,
  type DockerDeps,
} from '../../src/runtimes/score/sandbox/docker-run.ts'
import type { DockerSandbox } from '../../src/runtimes/score/sandbox/live-runs.ts'
import { createSandboxStore } from '../../src/runtimes/score/sandbox/sandbox-store.ts'
import { MadeUpClock, MadeUpDocker, MadeUpRows, serverOn } from '../score/docker-made-up.ts'
import { place, type Place } from './helpers.ts'

// The terminal of Code on the real tables and folders, with the real runner of the box on a made-up Docker and a clock moved
// by hand. A server can die between any two things it stores, and another one starts on what is left.

export const START = Date.parse('2026-12-23T08:00:00.000Z')

export interface World {
  /** Waits for it while the time goes on in small steps: `clock.until` would jump to the end of an open ask. */
  soon<T>(work: Promise<T>): Promise<T>
  at: Place
  clock: MadeUpClock
  docker: MadeUpDocker
  /** `code.command.updated` and `code.ask.updated`, in order. */
  events: { type: string; id: string; folder: string; at: number }[]
}
export interface Server {
  commands: CodeCommands
  asks: CodeAsks
  errors: unknown[]
  /** Keys of folders that were said to have changed. */
  told: string[]
  /** Whatever it waits for never comes, and it stores nothing more. */
  die(): void
}

/** `at`: folders and tables that were used before. */
export function world(at = place()): World {
  const clock = new MadeUpClock()
  clock.time = START
  const docker = new MadeUpDocker(clock)
  const events: World['events'] = []
  at.ingest.onCommitted((committed) => {
    for (const { type, data } of committed)
      if (type === 'code.command.updated' || type === 'code.ask.updated')
        events.push({ type, ...data, at: clock.time })
  })
  const soon: World['soon'] = async (work) => {
    let settled = false
    const done = () => void (settled = true)
    work.then(done, done)
    for (let n = 0; !settled; n += 1) {
      if (n > 1000) throw new Error('It takes too long')
      await clock.pass(n < 200 ? 1 : 100)
    }
    return work
  }
  return { soon, at, clock, docker, events }
}

export interface ServerOptions {
  /** Dies at its n-th write, before or after it is stored. */
  diesAt?: { write: number; stored: boolean }
  deps?: Partial<DockerDeps>
  /** Another box than the one on the made-up Docker. */
  box?: DockerSandbox
}

export function serve({ at, clock, docker }: World, options: ServerOptions = {}): Server {
  const { db } = at
  const { deps, die } = serverOn(docker, new MadeUpRows(docker))
  let dead = false
  let writes = 0
  const kill = () => {
    dead = true
    die()
  }
  const never = new Promise<never>(() => undefined)
  const ingest: Pick<Place['ingest'], 'submit'> = {
    async submit(observation) {
      if (dead) return never
      writes += 1
      const last = writes === options.diesAt?.write
      if (last && !options.diesAt!.stored) {
        kill()
        return never
      }
      const result = await at.ingest.submit(observation)
      if (last) kill()
      return dead ? never : result
    },
  }
  const rows = createSandboxStore(db, clock.now)
  const alive = (work: () => void): void => {
    if (dead) throw new Error('This server is dead')
    work()
  }
  const store = {
    open: rows.open,
    made: (row: Parameters<typeof rows.made>[0]) => alive(() => rows.made(row)),
    gone: (id: string) => alive(() => rows.gone(id)),
  }
  let listed = () => false
  void cleanUp({ ...deps, store }).then((answer) => (listed = answer.listed))
  const isOpen = db.sqlite.prepare("SELECT 1 FROM code_commands WHERE id = ? AND state = 'running'")
  const box =
    options.box ??
    createDockerSandbox({
      ...{ ...deps, store, leftoversListed: () => listed() },
      commandIsOpen: (id) => isOpen.get(id) !== undefined,
      ...options.deps,
    })
  const errors: unknown[] = []
  const told: string[] = []
  const onError = (error: unknown) => void errors.push(error)
  const common = { db, ingest, folders: at.folders, clock: deps.clock, onError }
  const asks = createAsks(common)
  const changed = { tell: (key: string) => void told.push(key) }
  const held = { sandbox: box, stopCommand: (id: string) => box.stopCommand(id) }
  const commands = createCodeCommands({ ...common, asks, box: held, changed })
  return { commands, asks, errors, told, die: kill }
}

/** The line that a container was given. */
export const lineOf = (args: readonly string[]): string => args.at(-1)!
export const folderOfBox = (args: readonly string[]): string => args[args.indexOf('--mount') + 1]!

export const askOf = (server: Pick<Server, 'asks'>, { askId }: CodeCommand): CodeAsk =>
  server.asks.list().find(({ id }) => id === askId)!

/** Says yes to what the command asks. */
export const allow = (server: Server, command: CodeCommand): Promise<CodeAsk> => {
  const { id, digest } = askOf(server, command)
  return server.asks.answer(id, 'allow', digest)
}
