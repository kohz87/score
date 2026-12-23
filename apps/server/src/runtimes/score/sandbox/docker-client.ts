import type { Clock } from '../types.ts'

// One way to ask `docker` something. The process is started by whoever is handed in (`start-process.ts`, or a made-up
// docker in the tests).

export interface DockerChild {
  /** Called for every piece of output from now on. Set it before anything is awaited. */
  onOutput(listener: (stream: 'out' | 'err', chunk: Buffer) => void): void
  /** The exit code, once all output has been handed over. Null: it couldn't start, or was killed. Never rejects. */
  readonly ended: Promise<number | null>
  kill(): void
}

/** Writes `stdin` and closes it. */
export type StartDocker = (
  file: string,
  args: readonly string[],
  options: { env: Record<string, string>; stdin?: Buffer },
) => DockerChild

export interface DockerClient {
  start: StartDocker
  /** The absolute path of `docker`, or null. */
  find(): string | null
  /** An empty folder of Score's own that only the owner can open. */
  emptyFolder: string
  /** Score's own `DOCKER_HOST`, if it has one. */
  dockerHost: string | undefined
  clock: Clock
}

/** `docker` answers from another computer: the folder it would show isn't the one that was checked. */
export const isRemote = (host: string | undefined): boolean =>
  host !== undefined && host !== '' && !/^unix:\/\/\/[^\0\r\n]+$/.test(host)

/** All that the program `docker` is told. An empty configuration, so no proxy password reaches a container. */
export function clientEnv(client: Pick<DockerClient, 'emptyFolder' | 'dockerHost'>) {
  const env: Record<string, string> = {
    PATH: '/usr/bin:/bin',
    HOME: client.emptyFolder,
    DOCKER_CONFIG: client.emptyFolder,
  }
  if (client.dockerHost) env.DOCKER_HOST = client.dockerHost
  return env
}

/** Null when there is no `docker` on this computer, or it can't be started. */
export function startDocker(
  client: DockerClient,
  args: readonly string[],
  stdin?: Buffer,
): DockerChild | null {
  const file = client.find()
  if (file === null || isRemote(client.dockerHost)) return null
  try {
    return client.start(file, args, { env: clientEnv(client), ...(stdin ? { stdin } : {}) })
  } catch {
    return null
  }
}

/**
 * Keeps the first `max` bytes of each stream and reads the rest, so the program never waits on a full pipe. `onKept` gets what
 * is kept, as it comes.
 */
export function keepOutput(
  child: DockerChild,
  max: number,
  onKept?: (stream: 'out' | 'err', piece: Buffer) => void,
) {
  const kept = { out: [] as Buffer[], err: [] as Buffer[] }
  const size = { out: 0, err: 0 }
  let cut = false
  let open = true
  child.onOutput((stream, chunk) => {
    if (!open) return
    const room = max - size[stream]
    if (chunk.length > room) cut = true
    if (room <= 0) return
    const piece = chunk.subarray(0, room)
    kept[stream].push(piece)
    size[stream] += piece.length
    onKept?.(stream, piece)
  })
  /** What there is now; nothing is kept after it. */
  return () => {
    open = false
    return { out: Buffer.concat(kept.out), err: Buffer.concat(kept.err), cut }
  }
}

/** True when the time is over, false when `signal` ended the wait. */
export const waited = (clock: Clock, ms: number, signal: AbortSignal): Promise<boolean> =>
  clock.sleep(ms, signal).then(
    () => !signal.aborted,
    () => false,
  )

/** What `work` says; null when that takes longer than `ms`, or `signal` ends the wait. The work itself goes on. */
export async function inTime<T>(
  clock: Clock,
  work: Promise<T>,
  ms: number,
  signal?: AbortSignal,
): Promise<T | null> {
  const timer = new AbortController()
  const ends = signal ? AbortSignal.any([signal, timer.signal]) : timer.signal
  try {
    return await Promise.race([work, waited(clock, ms, ends).then(() => null)])
  } finally {
    timer.abort()
  }
}

export interface DockerAnswer {
  code: number
  out: string
  err: string
}

const ANSWER_MAX = 1024 * 1024

/** One question with a short answer. Null: no answer in time, too long a one, or none at all. Never throws. */
export async function askDocker(
  client: DockerClient,
  args: readonly string[],
  timeoutMs: number,
): Promise<DockerAnswer | null> {
  const child = startDocker(client, args)
  if (child === null) return null
  const output = keepOutput(child, ANSWER_MAX)
  const timer = new AbortController()
  const code = await Promise.race([
    child.ended,
    waited(client.clock, timeoutMs, timer.signal).then(() => 'late' as const),
  ])
  timer.abort()
  if (code === 'late') child.kill()
  const { out, err, cut } = output()
  if (code === 'late' || code === null || cut) return null
  return { code, out: out.toString('utf8'), err: err.toString('utf8') }
}
