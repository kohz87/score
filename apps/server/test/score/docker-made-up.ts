import { randomBytes } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { setImmediate as turn, setTimeout as realWait } from 'node:timers/promises'
import type { CleanUpDeps, OpenSandbox } from '../../src/runtimes/score/sandbox/cleanup.ts'
import type { DockerChild, StartDocker } from '../../src/runtimes/score/sandbox/docker-client.ts'
import type { DockerDeps } from '../../src/runtimes/score/sandbox/docker-run.ts'
import type { SandboxRequest } from '../../src/runtimes/score/tools/sandbox.ts'
import type { Clock } from '../../src/runtimes/score/types.ts'

// A made-up Docker: a daemon that outlives the server, a clock that is moved by hand, and servers that can die.

export const INSTALLATION = '0123456789abcdef'
export const IMAGE = { name: 'example/tools:1', digest: `sha256:${'ab'.repeat(32)}` }

/** Lets everything run that doesn't wait for the clock. The runner looks at real folders, so one look is waited for too. */
/**
 * Work of the real computer that a test knows of. The made-up time stands still until it is done, or on a busy machine hours
 * would pass between a question to the disk and its answer.
 */
export const realWork = new Set<Promise<unknown>>()
async function settle(): Promise<void> {
  do {
    await Promise.allSettled(realWork)
    for (let n = 0; n < 2; n += 1) {
      await turn()
      await lstat('/')
      await turn()
    }
  } while (realWork.size > 0)
}

export class MadeUpClock implements Clock {
  time = 0
  private readonly timers = new Set<{ at: number; fire(): void }>()
  now = () => this.time
  sleep = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const timer = { at: this.time + ms, fire: resolve }
      this.timers.add(timer)
      const abort = () => {
        this.timers.delete(timer)
        reject(new Error('aborted'))
      }
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    })
  after(ms: number): Promise<void> {
    return this.sleep(ms, new AbortController().signal)
  }

  /** Moves the time on, timer by timer, until the promise is settled. */
  async until<T>(promise: Promise<T>): Promise<T> {
    let settled = false
    promise.then(
      () => (settled = true),
      () => (settled = true),
    )
    for (let idle = 0; idle < 2000;) {
      await settle()
      if (settled) return promise
      if (this.step(Number.POSITIVE_INFINITY)) idle = 0
      else {
        idle += 1
        await realWait(1)
      }
    }
    throw new Error('Nothing is left that could settle it')
  }
  /** Lets `ms` pass. */
  async pass(ms: number): Promise<void> {
    const end = this.time + ms
    do await settle()
    while (this.step(end))
    this.time = end
  }
  private step(limit: number): boolean {
    const [next] = [...this.timers].sort((a, b) => a.at - b.at)
    if (next === undefined || next.at > limit) return false
    this.timers.delete(next)
    this.time = Math.max(this.time, next.at)
    next.fire()
    return true
  }
}

export interface Container {
  id: string
  args: readonly string[]
  state: 'created' | 'running' | 'exited'
  code: number
  stdin: Buffer
  removed: PromiseWithResolvers<void>
}
/** What a program in a container does. It runs for `ms`; Infinity: until it is removed. */
export interface Program {
  ms: number
  code: number
  output: ['out' | 'err', Buffer][]
  /** What it prints later: after so many ms, while it is still there. */
  later?: [ms: number, 'out' | 'err', Buffer][]
}
/**
 * `error`: refused, nothing done. `hang`: nothing done, no answer. `silent`: done, no answer. `lost`: done, and the
 * connection breaks at once.
 */
export type Mode = 'ok' | 'error' | 'hang' | 'silent' | 'lost'
export type Verb = 'create' | 'start' | 'rm' | 'container' | 'ps' | 'version' | 'image'

interface Reply {
  code: number
  out?: string
  err?: string
}

export class MadeUpDocker {
  readonly containers = new Map<string, Container>()
  readonly calls: { file: string; args: readonly string[]; env: Record<string, string> }[] = []
  /** Every id whose program has begun. */
  readonly started: string[] = []
  program: (container: Container) => Program = () => ({ ms: 5, code: 0, output: [] })
  mode: (verb: Verb) => Mode = () => 'ok'
  latency: (verb: Verb) => number = () => 1
  onStart: (id: string) => void = () => undefined
  /** Other answers than its own, for the probe. */
  answer: (args: readonly string[]) => Reply | undefined = () => undefined

  constructor(readonly clock: MadeUpClock) {}

  readonly start: StartDocker = (file, args, { env, stdin }) => {
    this.calls.push({ file, args, env })
    const verb = args[0] as Verb
    const { promise: killed, resolve: kill } = Promise.withResolvers<null>()
    const listeners: ((stream: 'out' | 'err', chunk: Buffer) => void)[] = []
    const say = (stream: 'out' | 'err', chunk: Buffer) => listeners.forEach((l) => l(stream, chunk))
    const never = new Promise<null>(() => undefined)
    const work = async (): Promise<number | null> => {
      const mode = this.mode(verb)
      await this.clock.after(this.latency(verb))
      if (mode === 'hang') return never
      if (mode === 'error') {
        say('err', Buffer.from('Error response from daemon: something is wrong\n'))
        return 1
      }
      const doing = verb === 'start' ? this.begin(args.at(-1)!, stdin, say) : this.reply(args)
      if (mode === 'silent') return never
      if (mode === 'lost') return 1
      const { code, out, err } = await doing
      if (out) say('out', Buffer.from(out))
      if (err) say('err', Buffer.from(err))
      return code
    }
    const child: DockerChild = {
      onOutput: (listener) => void listeners.push(listener),
      ended: Promise.race([killed, work()]),
      kill: () => kill(null),
    }
    return child
  }

  private missing = (id: string): Reply => ({
    code: 1,
    err: `Error response from daemon: No such container: ${id}\n`,
  })

  private async begin(
    id: string,
    stdin: Buffer | undefined,
    say: (stream: 'out' | 'err', chunk: Buffer) => void,
  ): Promise<Reply> {
    const container = this.containers.get(id)
    if (!container) return this.missing(id)
    this.onStart(id)
    this.started.push(id)
    container.state = 'running'
    container.stdin = stdin ?? Buffer.alloc(0)
    const { ms, code, output, later = [] } = this.program(container)
    for (const [stream, chunk] of output) say(stream, chunk)
    for (const [after, stream, chunk] of later)
      void this.clock.after(after).then(() => {
        if (container.state === 'running' && this.containers.has(id)) say(stream, chunk)
      })
    const end = Number.isFinite(ms) ? this.clock.after(ms) : new Promise<void>(() => undefined)
    await Promise.race([end, container.removed.promise])
    if (!this.containers.has(id)) return { code: 137 }
    container.state = 'exited'
    container.code = code
    return { code }
  }

  private async reply(args: readonly string[]): Promise<Reply> {
    const other = this.answer(args)
    if (other) return other
    const id = args.at(-1)!
    if (args[0] === 'create') {
      const made = randomBytes(32).toString('hex')
      this.containers.set(made, {
        id: made,
        args,
        state: 'created',
        code: 0,
        stdin: Buffer.alloc(0),
        removed: Promise.withResolvers(),
      })
      return { code: 0, out: `${made}\n` }
    }
    if (args[0] === 'ps') {
      const label = id.slice('label='.length)
      const ids = [...this.containers.values()].filter((c) => c.args.includes(label))
      return { code: 0, out: ids.map((c) => `${c.id}\n`).join('') }
    }
    const container = this.containers.get(id)
    if (args[0] === 'rm') {
      const named = [...this.containers.values()].find(
        (c) => c.args[c.args.indexOf('--name') + 1] === id,
      )
      if (named) {
        this.containers.delete(named.id)
        named.removed.resolve()
        return { code: 0, out: `${id}\n` }
      }
      // As the real one: a missing container is said on the error stream, with the exit code 0.
      if (!container) return { ...this.missing(id), code: 0 }
      this.containers.delete(id)
      container.removed.resolve()
      return { code: 0, out: `${id}\n` }
    }
    if (!container) return this.missing(id)
    const at = container.state === 'created' ? '0001-01-01T00:00:00Z' : '2026-12-23T01:00:00.5Z'
    return { code: 0, out: `${at} ${container.state} ${container.code}\n` }
  }
}

/** The rows, which outlive a server too. */
export class MadeUpRows {
  readonly rows = new Map<string, OpenSandbox & { gone: boolean }>()
  constructor(private readonly docker: MadeUpDocker) {}
  made = (row: OpenSandbox) => void this.rows.set(row.id, { ...row, gone: false })
  gone = (id: string) => {
    const row = this.rows.get(id)
    if (!row) return
    if (this.docker.containers.has(row.containerId)) throw new Error('It is still there')
    row.gone = true
  }
  open = () => [...this.rows.values()].filter((row) => !row.gone)
}

/** One server. When it is dead, nothing it waits for ever comes, and it can start and store nothing. */
export function serverOn(docker: MadeUpDocker, rows: MadeUpRows, change: Partial<DockerDeps> = {}) {
  let dead = false
  const alive = <T>(promise: Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      promise.then(
        (value) => void (dead || resolve(value)),
        (error: Error) => void (dead || reject(error)),
      )
    })
  const checkAlive = () => {
    if (dead) throw new Error('This server is dead')
  }
  const closed = new AbortController()
  const deps: DockerDeps & CleanUpDeps = {
    start(file, args, options) {
      checkAlive()
      const child = docker.start(file, args, options)
      return { ...child, ended: alive(child.ended) }
    },
    find: () => '/usr/bin/docker',
    emptyFolder: '/work/empty',
    dockerHost: undefined,
    clock: { now: docker.clock.now, sleep: (ms, signal) => alive(docker.clock.sleep(ms, signal)) },
    store: {
      open: rows.open,
      made: (row) => (checkAlive(), rows.made(row)),
      gone: (id) => (checkAlive(), rows.gone(id)),
    },
    installationId: INSTALLATION,
    checkRoot: (folder) => Promise.resolve(folder),
    runIsOpen: () => true,
    commandIsOpen: () => true,
    image: () => IMAGE,
    user: { uid: 1000, gid: 1000 },
    fileProgram: (request) => ({
      program: ['/usr/local/bin/node', '-e', 'script'],
      stdin: Buffer.from(JSON.stringify(request)),
    }),
    leftoversListed: () => true,
    signal: closed.signal,
    ...change,
  } as DockerDeps & CleanUpDeps
  return { deps, die: () => void (dead = true), closed }
}

/** Of a run, unless `for` says otherwise. */
export type RequestChange = Partial<SandboxRequest> & { runId?: string; agentId?: string }

export function shell(command: string, change: RequestChange = {}): SandboxRequest {
  const { runId = 'run', agentId = 'builder', ...rest } = change
  return {
    requestId: 'run:1:1',
    for: { runId, agentId },
    place: { sandbox: 'docker', network: false, folder: '/work/example' },
    program: { kind: 'shell', command },
    timeoutMs: 120_000,
    signal: new AbortController().signal,
    ...rest,
  }
}
