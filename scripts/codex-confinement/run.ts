// Starts one confined program for the Codex checks and collects what it prints.
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { redact } from '../../apps/server/src/redact.ts'
import {
  confinedCommand,
  confinementProblem,
  type Confinement,
} from '../../apps/server/src/runtimes/confine/args.ts'

export interface Ran {
  /** Codex's records, one JSON object per line. */
  events: Record<string, unknown>[]
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
}

export interface Running {
  pid: number
  /** Resolves with the first record of this type, or null when the program ended without one. */
  saw(type: string): Promise<Record<string, unknown> | null>
  /** Score's Stop: SIGINT to the group. */
  stop(): void
  done: Promise<Ran>
}

export function start(
  bwrap: string,
  confinement: Confinement,
  { forbidden, stdin = '', timeoutMs }: { forbidden: string[]; stdin?: string; timeoutMs: number },
): Running {
  const problem = confinementProblem(confinement, forbidden)
  if (problem) throw new Error(problem)
  const { file, args, env } = confinedCommand(bwrap, confinement)
  const child = spawn(file, args, { cwd: '/', env, stdio: 'pipe', detached: true })
  const ran: Ran = { events: [], stdout: '', stderr: '', exitCode: null, timedOut: false }
  const waiting = new Set<() => void>()
  let ended = false
  const wake = () => waiting.forEach((check) => check())
  let rest = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    ran.stdout += chunk
    const lines = (rest + chunk).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines)
      try {
        const value: unknown = JSON.parse(line)
        if (typeof value === 'object' && value !== null)
          ran.events.push(value as Record<string, unknown>)
      } catch {
        // not a record
      }
    wake()
  })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (ran.stderr += chunk))
  child.stdin.on('error', () => undefined).end(stdin)
  const timer = setTimeout(() => {
    ran.timedOut = true
    child.kill('SIGKILL')
  }, timeoutMs)
  const done = new Promise<Ran>((resolve) => {
    const end = () => {
      clearTimeout(timer)
      ended = true
      wake()
      resolve(ran)
    }
    child.on('error', (error) => {
      ran.stderr += error.message
      end()
    })
    child.on('close', (code) => {
      ran.exitCode = code
      end()
    })
  })
  return {
    pid: child.pid ?? 0,
    done,
    stop: () => {
      if (child.pid !== undefined && !ended) process.kill(-child.pid, 'SIGINT')
    },
    saw: (type) =>
      new Promise((resolve) => {
        const check = () => {
          const found = ran.events.find((event) => event.type === type)
          if (!found && !ended) return
          waiting.delete(check)
          resolve(found ?? null)
        }
        waiting.add(check)
        check()
      }),
  }
}

/** Every process below this one, as `pid:start time`. */
export function below(pid: number): string[] {
  const all = readdirSync('/proc')
    .filter((name) => /^\d+$/.test(name))
    .flatMap((name) => {
      try {
        const stat = readFileSync(`/proc/${name}/stat`, 'utf8')
        const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
        return [{ pid: Number(name), parent: Number(fields[1]), key: `${name}:${fields[19]}` }]
      } catch {
        return []
      }
    })
  const found: string[] = []
  for (const queue = [pid]; queue.length > 0;) {
    const parent = queue.pop()
    for (const entry of all)
      if (entry.parent === parent) {
        found.push(entry.key)
        queue.push(entry.pid)
      }
  }
  return found
}

export const alive = (key: string): boolean => {
  const [pid, started] = key.split(':')
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] === started
  } catch {
    return false
  }
}

/** Why a turn failed, short and safe to show: secrets and addresses are taken out before it is cut. */
export function whyFailed(ran: Ran): string {
  if (ran.timedOut) return 'It took too long.'
  const messages = ran.events.flatMap((event) => {
    const error = event.error as { message?: unknown } | undefined
    return [event.message, error?.message].filter((text) => typeof text === 'string')
  })
  const text = redact((messages.at(-1) ?? ran.stderr.trim()) || `It ended with ${ran.exitCode}.`)
    .replace(/[^\s@]+@[^\s@]+/g, '[address]')
    .replace(/\s+/g, ' ')
  return text.length > 300 ? `… ${text.slice(-300)}` : text
}
