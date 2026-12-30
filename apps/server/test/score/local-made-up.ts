import type { MemberIdentity } from '../../src/runtimes/coding/proc.ts'
import { localPrograms } from '../../src/runtimes/confine/open-bound.ts'
import type { ProbeResult } from '../../src/runtimes/confine/probe.ts'
import type { Processes } from '../../src/runtimes/score/sandbox/local-ending.ts'
import type { LocalDeps } from '../../src/runtimes/score/sandbox/local-run.ts'
import type { LocalSandboxRow } from '../../src/runtimes/score/sandbox/local-store.ts'
import { heldHelper, type StartHeld } from '../../src/runtimes/score/sandbox/start-process.ts'
import type { SandboxRequest } from '../../src/runtimes/score/tools/sandbox.ts'
import { shell, type MadeUpClock, type RequestChange } from './docker-made-up.ts'

// A made-up computer: processes that can outlive the server, numbers that are given out again, and a made-up bwrap.

interface Process {
  start: string
  /** The other one of the pair: bwrap and the first process inside. */
  inside?: number
  parent?: number
  over(): void
}

export interface Plan {
  /** How long the program runs; Infinity: until it is killed. */
  ms: number
  code: number
  /** `ok`; bwrap can't set its walls up; the helper ends before bwrap; it can't be started. */
  begins: 'ok' | 'no walls' | 'no helper' | 'not at all'
  /** How long the first process inside outlives bwrap; Infinity: until it is killed itself. */
  lingers: number
  /** How many kills do nothing. */
  deaf: number
}

export class MadeUpComputer implements Processes {
  readonly processes = new Map<number, Process>()
  /** The numbers whose program has begun. */
  readonly began: number[] = []
  readonly commands: { file: string; args: readonly string[]; env: Record<string, string> }[] = []
  /** Kills that were sent to a process that isn't the one that was meant. */
  readonly wrong: MemberIdentity[] = []
  onBegin: (pid: number) => void = () => undefined
  boot = 'boot-1'
  private next = 100
  private ticks = 0
  constructor(
    readonly clock: MadeUpClock,
    readonly plan: Plan,
  ) {}

  add(pid = (this.next += 1), over: () => void = () => undefined): number {
    this.processes.set(pid, { start: String((this.ticks += 1)), over })
    return pid
  }
  remove(pid: number | undefined): void {
    const process = pid === undefined ? undefined : this.processes.get(pid)
    if (process === undefined) return
    this.processes.delete(pid!)
    process.over()
    const inside = process.inside === undefined ? undefined : this.processes.get(process.inside)
    // The number of the first process inside may be somebody else's by now.
    if (inside?.parent === pid && Number.isFinite(this.plan.lingers))
      void this.clock.after(this.plan.lingers).then(() => {
        if (this.processes.get(process.inside!) === inside) this.remove(process.inside)
      })
  }

  bootId = () => this.boot
  started = (pid: number) => this.processes.get(pid)?.start ?? null
  startOf = (pid: number, parent: number) =>
    this.processes.get(pid)?.parent === parent ? this.started(pid) : null
  lives = ({ pid, startTime }: MemberIdentity) => this.started(pid) === startTime
  end = (process: MemberIdentity) => {
    // The real one looks again while it holds the process. This one notes that it was asked for a wrong one.
    if (!this.lives(process)) return void this.wrong.push(process)
    if (this.plan.deaf > 0) return void (this.plan.deaf -= 1)
    this.remove(process.pid)
  }

  start: StartHeld = (file, args, { env, open, filter }) => {
    // Local commands, connector programs and screens all start here: none hands on a file Score was started with (CI-1).
    const helper = heldHelper(open, filter)
    if (args.slice(0, helper.length).join('\n') !== helper.join('\n'))
      throw new Error('started without the helper that closes the other files')
    this.commands.push({ file, args, env })
    const { ms, code, begins } = this.plan
    const { promise: ended, resolve } = Promise.withResolvers<number | null>()
    let say: (text: string) => void = () => undefined
    if (begins === 'not at all') resolve(null)
    const pid = begins === 'not at all' ? null : this.add(undefined, () => resolve(null))
    const process = pid === null ? undefined : this.processes.get(pid)
    const go = () => {
      // Its number may be somebody else's by now.
      const isThere = () => process !== undefined && this.processes.get(pid!) === process
      if (pid === null || process === undefined || !isThere()) return
      const end = (exit: number) => {
        if (!isThere()) return
        resolve(exit)
        this.remove(pid)
      }
      if (begins === 'no helper') return end(127)
      process.inside = this.add()
      this.processes.get(process.inside)!.parent = pid
      const first = `{ "child-pid": ${process.inside}, "net-namespace": 1 }\n`
      say(first)
      if (begins === 'no walls') return end(1)
      this.began.push(pid)
      this.onBegin(pid)
      if (Number.isFinite(ms))
        void this.clock.after(ms).then(() => {
          if (!isThere()) return
          say(`${first}{ "exit-code": ${code} }\n`)
          end(code)
        })
    }
    return {
      identity: pid === null ? null : { pid, startTime: this.started(pid)! },
      onOutput: () => undefined,
      onStatus: (listener) => void (say = listener),
      ended,
      kill: () => undefined,
      go: () => void this.clock.after(1).then(go),
    }
  }
}

export const passed: ProbeResult = { passed: true, checks: [] }
export const failed: ProbeResult = { passed: false, reason: 'A wall is missing.', checks: [] }

/** The rows, which outlive a server. */
export class LocalRows {
  readonly rows = new Map<string, LocalSandboxRow & { bootId: string; gone: boolean }>()
  constructor(private readonly computer: MadeUpComputer) {}
  made = (row: LocalSandboxRow) =>
    void this.rows.set(row.id, { ...row, bootId: this.computer.boot, gone: false })
  gone = (id: string) => {
    const row = this.rows.get(id)
    if (!row) return
    if (row.bootId === this.computer.boot && this.computer.lives(row.process))
      throw new Error('It is still there')
    row.gone = true
  }
  open = () => [...this.rows.values()].filter((row) => !row.gone)
}

export function localServer(
  computer: MadeUpComputer,
  rows: LocalRows,
  change: Partial<LocalDeps> = {},
) {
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
  const deps: LocalDeps & { store: LocalRows } = {
    start(...call) {
      checkAlive()
      const child = computer.start(...call)
      return { ...child, ended: alive(child.ended), go: () => void (dead || child.go()) }
    },
    confinement: () => ({ networkOff: passed, networkOn: passed }),
    bwrap: () => ({ ok: true, path: '/usr/bin/bwrap' }),
    python: () => '/usr/bin/python3',
    forbidden: [],
    programs: localPrograms(),
    checkRoot: (folder) => Promise.resolve(folder),
    runIsOpen: () => true,
    leftoversListed: () => true,
    processes: {
      lives: computer.lives,
      startOf: computer.startOf,
      bootId: computer.bootId,
      end: (process) => void (dead || computer.end(process)),
    },
    units: { ready: () => true, wrap: (_id, command) => command },
    clock: {
      now: computer.clock.now,
      sleep: (ms, signal) => alive(computer.clock.sleep(ms, signal)),
    },
    ...change,
    store: Object.assign(Object.create(rows) as LocalRows, {
      made: (row: LocalSandboxRow) => (checkAlive(), rows.made(row)),
      gone: (id: string) => (checkAlive(), rows.gone(id)),
    }),
  }
  return { deps, die: () => void (dead = true) }
}

export const localShell = (
  folder: string,
  command: string,
  change: RequestChange = {},
): SandboxRequest =>
  shell(command, { place: { sandbox: 'local', network: false, folder }, ...change })
