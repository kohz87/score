import { spawn } from 'node:child_process'
import { chmod, mkdir, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { Clock } from '../../runtimes/score/types.ts'

// The only place in Code that starts Git on this computer (RT.U4-5), and never on a folder of agents: only on Score's clean
// copies. Two kinds of call that are never mixed. One takes files over, and has neither the person's settings nor a way to the
// network. The other has the network and the person's sign-in, exactly as Git finds it for them; Score doesn't look at it.

export interface GitEnd {
  /** Null: it didn't end by itself. */
  code: number | null
  /**
   * `late`: its time was up. `stopped`: Score is being stopped. Both: it may have done its work, or a part. `full`: it printed
   * more than was asked for, and was ended there.
   */
  why: 'ended' | 'late' | 'stopped' | 'full' | 'not_started'
  /** The first of it. */
  out: Buffer
  /** The last of it. */
  err: Buffer
  /** There was more than was kept. */
  cut: boolean
}
export interface RemoteGit {
  /**
   * Without the person's settings and without the network. Only files may be read as a "remote". `max`: more is `full`.
   * `lists`: only names and ids are read, for which little memory is enough.
   */
  local(
    copy: string,
    args: readonly string[],
    options?: { input?: string; max?: number; lists?: boolean },
  ): Promise<GitEnd>
  /** With the person's own Git settings, sign-in and network. */
  network(copy: string, args: readonly string[], signal: AbortSignal): Promise<GitEnd>
}

export interface RemoteGitDeps {
  /** Score's own folder. */
  home: string
  /** What Git needs to find the person's sign-in, and nothing else of Score's environment. */
  person: { HOME: string; PATH: string; SSH_AUTH_SOCK?: string | undefined }
  clock: Clock
  /** For tests, which have no network: other protocols the second kind may use. The server never sets it (static check). */
  protocolsOfTests?: string
}

export const NETWORK_MS = 120_000
const LOCAL_MS = 120_000
/** Between asking the group to end and ending it. */
const LAST_MS = 5_000
/** Something that Git left running, such as a shared SSH connection, can hold its output open. */
const REST_MS = 1_000
const KEPT_BYTES = 64 * 1024

const settings = (values: Readonly<Record<string, string>>): string[] =>
  Object.entries(values).flatMap(([name, value]) => ['-c', `${name}=${value}`])

/** Before everything else, so that they win over the person's settings. */
const ALWAYS = settings({
  'http.followRedirects': 'false',
  'submodule.recurse': 'false',
  'push.recurseSubmodules': 'no',
  'fetch.recurseSubmodules': 'no',
  'core.hooksPath': '/dev/null',
  'core.fsmonitor': 'false',
  'core.pager': 'cat',
  'transfer.fsckObjects': 'true',
  'fetch.fsckObjects': 'true',
  // Nothing goes on after Git has ended.
  'gc.autoDetach': 'false',
  'maintenance.autoDetach': 'false',
  // What comes stays packed as it came: a few KB can unfold to many GB of single files.
  'fetch.unpackLimit': '1',
  // With `GIT_ALLOC_LIMIT`: how much memory a small file with a large text in it can take.
  'core.bigFileThreshold': '50m',
  'pack.threads': '2',
  'pack.windowMemory': '256m',
})

const QUIET = {
  LANG: 'C',
  LC_ALL: 'C',
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '/bin/false',
  GIT_NO_REPLACE_OBJECTS: '1',
  GIT_NO_LAZY_FETCH: '1',
  // For one text. Git ends when it would need more: a change of 16 KB can ask for all the memory of this computer.
  GIT_ALLOC_LIMIT: '600m',
}
/** Git collects a whole list before it prints it, and folders in folders can make billions of names of a few hundred bytes. */
const LIST_LIMIT = { GIT_ALLOC_LIMIT: '8m' }

/**
 * Asks nothing: a password, or whether an unknown host is the right one, is then a "no". As a program and not as
 * `GIT_SSH_COMMAND`, which would win over `core.sshCommand`, where some people name their key. That one can't ask either: it has
 * no terminal.
 */
const SSH = '#!/bin/sh\nexec ssh -o BatchMode=yes "$@"\n'

/** Keeps the first or the last bytes of what is printed. */
function keep(max: number, which: 'first' | 'last') {
  const parts: Buffer[] = []
  let size = 0
  let cut = false
  return {
    take(part: Buffer): void {
      if (which === 'first') {
        const room = max - size
        cut ||= part.length > room
        if (room <= 0) return
        parts.push(part.subarray(0, room))
        size += Math.min(part.length, room)
        return
      }
      parts.push(part)
      size += part.length
      while (size - parts[0]!.length >= max) {
        size -= parts.shift()!.length
        cut = true
      }
    },
    isCut: () => cut,
    end: () => ({ bytes: Buffer.concat(parts), cut }),
  }
}

export function createRemoteGit(deps: RemoteGitDeps): RemoteGit {
  const { home, person, clock, protocolsOfTests } = deps
  const passes = (ms: number, signal: AbortSignal) =>
    clock.sleep(ms, signal).then(
      () => true,
      () => false,
    )

  async function run(
    copy: string,
    args: readonly string[],
    env: Record<string, string>,
    options: { input?: string; max: number; ms: number; signal?: AbortSignal; endsFull?: true },
  ): Promise<GitEnd> {
    const { input, max, ms, signal, endsFull } = options
    const nothing = { out: Buffer.alloc(0), err: Buffer.alloc(0), cut: false }
    if (signal?.aborted) return { code: null, why: 'not_started', ...nothing }
    const child = spawn('git', [`--git-dir=${copy}`, ...ALWAYS, ...args], {
      ...{ cwd: path.dirname(copy), env, shell: false },
      stdio: ['pipe', 'pipe', 'pipe'],
      // A group of its own, so that all of it can be ended; and no terminal that somebody could be asked on.
      detached: true,
    })
    const out = keep(max, 'first')
    const err = keep(KEPT_BYTES, 'last')
    const full = new Promise<'full'>((resolve) =>
      child.stdout.on('data', (part: Buffer) => {
        out.take(part)
        if (endsFull && out.isCut()) resolve('full')
      }),
    )
    child.stderr.on('data', err.take)
    child.stdin.on('error', () => undefined)
    child.stdin.end(input ?? '')
    const closed = new Promise<void>((resolve) => child.on('close', () => resolve()))
    const exited = new Promise<number | null | 'not_started'>((resolve) => {
      child.on('exit', (code) => resolve(code))
      child.on('error', () => resolve('not_started'))
    })
    const over = new AbortController()
    const endGroup = (how: NodeJS.Signals) => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, how)
      } catch {
        // It is over already.
      }
    }
    const first = await Promise.race([
      exited.then((code) => ({ code })),
      full,
      passes(ms, over.signal).then(() => 'late' as const),
      new Promise<'stopped'>((resolve) =>
        signal?.addEventListener('abort', () => resolve('stopped'), {
          ...{ once: true, signal: over.signal },
        }),
      ),
    ])
    let code: number | null = null
    if (typeof first === 'string') {
      endGroup('SIGTERM')
      await Promise.race([exited, passes(LAST_MS, over.signal)])
      endGroup('SIGKILL')
      await exited
    } else if (first.code === 'not_started') {
      over.abort()
      return { code: null, why: 'not_started', ...nothing }
    } else code = first.code
    await Promise.race([closed, passes(REST_MS, over.signal)])
    over.abort()
    child.stdout.destroy()
    child.stderr.destroy()
    const [said, wrong] = [out.end(), err.end()]
    return {
      ...{ code, why: typeof first === 'string' ? first : 'ended' },
      ...{ out: said.bytes, err: wrong.bytes, cut: said.cut || wrong.cut },
    }
  }

  let ssh: Promise<string> | undefined
  async function sshProgram(): Promise<string> {
    const folder = path.join(home, 'code', 'bin')
    // Git knows by this name what kind of program it is.
    const program = path.join(folder, 'ssh')
    const made = path.join(folder, randomUUID())
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await writeFile(made, SSH, { flag: 'wx', mode: 0o700 })
    await chmod(made, 0o700)
    await rename(made, program)
    return program
  }

  return {
    local: (copy, args, { input, max = KEPT_BYTES, lists } = {}) =>
      run(
        copy,
        args,
        {
          ...{ ...QUIET, ...(lists && LIST_LIMIT) },
          PATH: person.PATH,
          HOME: '/nonexistent',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_ATTR_NOSYSTEM: '1',
          GIT_ALLOW_PROTOCOL: 'file',
        },
        { ...(input !== undefined && { input }), max, ms: LOCAL_MS, endsFull: true },
      ),
    async network(copy, args, signal) {
      ssh ??= sshProgram()
      const GIT_SSH = await ssh.catch((error: unknown) => {
        ssh = undefined
        throw error
      })
      const { HOME, PATH, SSH_AUTH_SOCK } = person
      const own = { HOME, PATH, ...(SSH_AUTH_SOCK && { SSH_AUTH_SOCK }) }
      const allowed = protocolsOfTests ?? 'https:ssh'
      return run(
        copy,
        args,
        { ...QUIET, ...own, GIT_SSH, GIT_ALLOW_PROTOCOL: allowed },
        { max: KEPT_BYTES, ms: NETWORK_MS, signal },
      )
    },
  }
}
