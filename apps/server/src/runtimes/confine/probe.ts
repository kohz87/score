import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { processStart } from '../coding/proc.ts'
import {
  confinedCommand,
  confinementProblem,
  DEFAULT_PATH,
  realResolvConf,
  type ConfinedCommand,
  type Confinement,
  type Handles,
} from './args.ts'
import { findBwrap, type FoundBwrap } from './find-bwrap.ts'
import { closeBound, openBound } from './open-bound.ts'
import {
  IN_FILE,
  OUT_FILE,
  probeProgram,
  readAnswers,
  type Check,
  type ProbeFacts,
} from './probe-script.ts'

// Does the sandbox hide what it must? An exit code can't tell (systemd's own options start without an error here and hide
// nothing), so a program is started exactly as real work is, and tries.

export type ProbeResult =
  { passed: true; checks: Check[] } | { passed: false; reason: string; checks: Check[] }

export interface ProbeDeps {
  /** Score's home: the canary is written there, and `sealing.key` lies there. */
  home: string
  /** Every folder no program may see, in all its forms: Score's home, the login folders, the journal … */
  forbidden: readonly string[]
  network: boolean
  /** `$XDG_RUNTIME_DIR`, where the user's service bus is. */
  runtimeDir?: string | undefined
  timeoutMs?: number
  /** Test seams: another bwrap, and a command with a wall taken away. */
  find?: () => FoundBwrap
  command?: (
    bwrap: string,
    confinement: Confinement,
    handles: Handles,
  ) => Omit<ConfinedCommand, 'env'> & {
    env: Record<string, string>
  }
}

const MAX_OUTPUT = 64 * 1024
const word = () => randomBytes(16).toString('hex')

/** What it printed, or null when it didn't end in time or couldn't start. How it ended says nothing and isn't asked. */
function outputOf(
  { file, args, env }: { file: string; args: string[]; env: Record<string, string> },
  timeoutMs: number,
  open: readonly number[],
): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd: '/', env, stdio: ['ignore', 'pipe', 'ignore', ...open] })
    let output = ''
    const settle = (value: string | null) => {
      clearTimeout(timer)
      resolve(value)
    }
    // --die-with-parent ends everything inside with bwrap. Nothing here waits for the pipe to close.
    const giveUp = () => {
      child.kill('SIGKILL')
      child.stdout?.destroy()
      settle(null)
    }
    const timer = setTimeout(giveUp, timeoutMs)
    if (child.stdout === null) throw new Error('no output')
    const { stdout } = child
    stdout.setEncoding('utf8')
    stdout.on('data', (chunk: string) => {
      output += chunk
      if (output.length > MAX_OUTPUT) giveUp()
    })
    child.on('error', () => settle(null))
    child.on('close', () => settle(output))
  })
}

/** `where` is a port of 127.0.0.1 or, with a NUL before it, the name of a socket without a file. */
async function listen(server: Server, where: { port: 0; host: string } | { path: string }) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(where, resolve)
  })
}

/** A port of this computer that says one word to whoever connects. */
async function openPort() {
  const text = word()
  let reached = false
  const server = createServer((socket) => {
    reached = true
    socket.on('error', () => undefined)
    socket.end(`${text}\n`)
  })
  await listen(server, { port: 0, host: '127.0.0.1' })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return { server, port: { number: address.port, text, reached: () => reached } }
}

const readOrNull = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** Longer than any probe takes, so what is older belongs to none that still runs, of this server or another one. */
const LEFT_BEHIND_MS = 10 * 60_000

/** Removes what probes left that were killed. What can't be read or removed stays: it changes no answer. */
function removeLeftBehind(home: string): void {
  for (const folder of new Set([home, '/tmp', tmpdir()]))
    try {
      for (const name of readdirSync(folder)) {
        if (!/^(?:confine-canary|score-confine)-/.test(name)) continue
        const path = join(folder, name)
        const found = lstatSync(path, { throwIfNoEntry: false })
        if (found?.uid === process.getuid?.() && Date.now() - found!.mtimeMs > LEFT_BEHIND_MS)
          rmSync(path, { recursive: true, force: true })
      }
    } catch {
      continue
    }
}

/** One probe for one network setting: a writable workspace, then a read-only one. Never throws. */
export async function probeConfinement(deps: ProbeDeps): Promise<ProbeResult> {
  const found = (deps.find ?? findBwrap)()
  if (!found.ok) return { passed: false, reason: found.reason, checks: [] }
  const checks: Check[] = []
  const failed = (reason: string): ProbeResult => ({ passed: false, reason, checks })
  removeLeftBehind(deps.home)
  // Of random name and content, and only the owner may read them. A Score killed in this second leaves them behind for a
  // later probe to remove; they are no secret of anyone. The second lies in /tmp itself, wherever this process keeps its temporary files.
  const canary = join(deps.home, `confine-canary-${word()}`)
  const tmpCanary = `/tmp/score-confine-canary-${process.pid}-${word()}`
  const socket = `score-confine-${word()}`
  const socketServer = createServer((connection) => connection.destroy())
  let folder: string | undefined
  let opened: Awaited<ReturnType<typeof openPort>> | undefined
  try {
    const start = processStart(process.pid)
    if (start === null) return failed('Score can’t read this computer’s process list.')
    for (const path of [canary, tmpCanary])
      writeFileSync(path, word() + word(), { mode: 0o600, flag: 'wx' })
    await listen(socketServer, { path: `\0${socket}` })
    folder = realpathSync(mkdtempSync(join(tmpdir(), `score-confine-${process.pid}-`)))
    if (!deps.network) opened = await openPort()
    for (const workspaceWritable of [true, false]) {
      const workspace = join(folder, workspaceWritable ? 'writable' : 'read-only')
      const facts: Omit<ProbeFacts, 'written'> = {
        word: word(),
        workspaceText: word(),
        canary,
        tmpCanary,
        socket,
        sealingKey: join(deps.home, 'sealing.key'),
        userBus: join(deps.runtimeDir ?? `/run/user/${process.getuid?.() ?? 0}`, 'bus'),
        process: { pid: process.pid, start },
        port: opened?.port ?? null,
        resolvConf: deps.network ? realResolvConf() : null,
        hidden: deps.forbidden,
        workspaceWritable,
      }
      mkdirSync(workspace)
      writeFileSync(join(workspace, IN_FILE), facts.workspaceText)
      const confinement: Confinement = {
        ...probeProgram(realpathSync('/bin/sh'), facts),
        programFolders: [],
        workspace,
        workspaceWritable,
        network: deps.network,
        resolvConf: facts.resolvConf,
        home: '/tmp',
        env: { PATH: DEFAULT_PATH },
      }
      const problem = confinementProblem(confinement, deps.forbidden)
      if (problem) return failed(problem)
      const open = openBound(confinement)
      const output = await outputOf(
        (deps.command ?? confinedCommand)(found.path, confinement, { folders: 3 }),
        deps.timeoutMs ?? 10_000,
        open,
      ).finally(() => closeBound(open))
      const answers =
        output === null
          ? null
          : readAnswers(output, { ...facts, written: readOrNull(join(workspace, OUT_FILE)) })
      if (answers === null) return failed('The test program didn’t run to its end in the sandbox.')
      checks.push(...answers)
    }
    const wrong = checks.filter((check) => !check.ok && !check.known)
    if (wrong.length === 0) return { passed: true, checks }
    return failed(
      `The sandbox doesn’t hold: ${wrong
        .map(
          ({ name, answer, workspace }) =>
            `${name}: ${answer ?? 'no answer'} (${workspace} folder)`,
        )
        .join('; ')}.`,
    )
  } catch (error) {
    return failed(
      `The sandbox couldn’t be tested (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}).`,
    )
  } finally {
    opened?.server.close()
    socketServer.close()
    for (const path of [canary, tmpCanary]) rmSync(path, { force: true })
    if (folder) rmSync(folder, { recursive: true, force: true })
  }
}
