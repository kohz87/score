import { spawn, type ChildProcess } from 'node:child_process'
import { accessSync, constants, mkdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { PDEATHSIG_SCRIPT } from '../../coding/pdeathsig-exec.ts'
import { processStart, type MemberIdentity } from '../../coding/proc.ts'
import type { DockerChild, StartDocker } from './docker-client.ts'

// The only file of this folder that starts a process (scripts/process-starts-static.test.mjs).

function asChild(child: ChildProcess, stdin: Buffer | undefined, talk = false): DockerChild {
  const ended = new Promise<number | null>((resolve) => {
    child.on('error', () => resolve(null))
    child.on('close', (code) => resolve(code))
  })
  // A program that ends without reading its input isn't an error of ours.
  child.stdin?.on('error', () => undefined)
  if (!talk) child.stdin?.end(stdin)
  return {
    onOutput(listener) {
      child.stdout?.on('data', (chunk: Buffer) => listener('out', chunk))
      child.stderr?.on('data', (chunk: Buffer) => listener('err', chunk))
    },
    ended,
    kill() {
      child.kill('SIGKILL')
      child.stdout?.destroy()
      child.stderr?.destroy()
    },
  }
}

export const startProcess: StartDocker = (file, args, { env, stdin }) =>
  asChild(spawn(file, args, { cwd: '/', env, stdio: 'pipe', windowsHide: true }), stdin)

/** The numbers under which a held program finds the pipe it waits on, bwrap's status and the open folders. */
export const HELD = { gate: 3, status: 4, folders: 5 } as const

/**
 * What comes before the command: the helper that waits on the gate. It closes every open file but the ones named here, since
 * Node also hands on those that Score itself was started with.
 */
export const heldHelper = (open: readonly number[], filter?: Buffer): string[] => [
  ...['-I', PDEATHSIG_SCRIPT, String(process.pid), String(HELD.gate)],
  ...['--fds', String(HELD.folders + open.length + (filter ? 1 : 0)), '--'],
]

export interface HeldChild extends DockerChild {
  /** Null: it couldn't start. */
  readonly identity: MemberIdentity | null
  /** All that came on the status pipe so far, at every new piece. Set it before anything is awaited. */
  onStatus(listener: (text: string) => void): void
  /** With `talk`: writes to its input. Null closes that. */
  say?(text: string | null): void
  /** Lets it go on. Without this it ends when Score does, or when it is killed. */
  go(): void
}

/** `file` waits for one byte on the gate (`coding/pdeathsig-exec.py`). It leads a process group of its own. */
export type StartHeld = (
  file: string,
  args: readonly string[],
  /** `talk`: its input stays open (`say`). `filter`: bwrap reads it from the number behind the open folders (`noKeys`). */
  options: {
    env: Record<string, string>
    open: readonly number[]
    stdin?: Buffer
    talk?: boolean
    filter?: Buffer
  },
) => HeldChild

export const startHeld: StartHeld = (file, args, { env, open, stdin, talk, filter }) => {
  const child = spawn(file, args, {
    cwd: '/',
    env,
    detached: true,
    // Without input it is /dev/null: Node's pipes are sockets, and a program can't open those by name.
    stdio: [
      stdin || talk ? 'pipe' : 'ignore',
      'pipe',
      'pipe',
      'pipe',
      'pipe',
      ...open,
      ...(filter ? ['pipe' as const] : []),
    ],
  })
  if (filter) {
    const way = child.stdio[HELD.folders + open.length] as Writable | undefined
    way?.on('error', () => undefined)
    way?.end(filter)
  }
  const gate = child.stdio[HELD.gate] as Writable | undefined
  const status = child.stdio[HELD.status] as Readable | undefined
  gate?.on('error', () => undefined)
  status?.on('error', () => undefined)
  // Read before anything else can happen: until Node has taken its exit, the number can't be somebody else's.
  const startTime = child.pid === undefined ? null : processStart(child.pid)
  return {
    ...asChild(child, stdin, talk),
    ...(talk && {
      say: (text: string | null) =>
        void (text === null
          ? child.stdin?.end()
          : child.stdin?.writable && child.stdin.write(text)),
    }),
    identity: startTime === null ? null : { pid: child.pid!, startTime },
    onStatus(listener) {
      let text = ''
      status?.on('data', (chunk: Buffer) => listener((text += chunk.toString('latin1'))))
    },
    go: () => void gate?.end('g'),
  }
}

/** Never looked for in `PATH`, which a person's shell or a project can change. */
const PLACES = ['/usr/bin/docker', '/usr/local/bin/docker', '/bin/docker']

export function findDocker(places: readonly string[] = PLACES): string | null {
  for (const path of places)
    try {
      accessSync(path, constants.X_OK)
      if (statSync(path).isFile()) return path
    } catch {
      // Not here.
    }
  return null
}

/** Makes `<home>/docker-client` anew: `docker` reads its settings there, and there must be none. */
export function emptyClientFolder(home: string): string {
  const folder = join(home, 'docker-client')
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(folder, { mode: 0o700 })
  return folder
}
