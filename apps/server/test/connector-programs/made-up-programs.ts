import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { sealer } from '../../src/auth/sealing.ts'
import { createKeeper } from '../../src/connector-programs/keeper.ts'
import type { KeeperDeps } from '../../src/connector-programs/keeper-types.ts'
import type { ProgramMaker } from '../../src/connector-programs/maker.ts'
import {
  createCheck,
  createConnectorPrograms,
  storeTools,
} from '../../src/connector-programs/programs.ts'
import { createProgramRuns, programRow, programSeals } from '../../src/connector-programs/store.ts'
import type { Code } from '../../src/connector-programs/types.ts'
import type { ScoreDb } from '../../src/db/index.ts'
import { localPrograms } from '../../src/runtimes/confine/open-bound.ts'
import type { StartHeld } from '../../src/runtimes/score/sandbox/start-process.ts'
import { dir } from '../db-helpers.ts'
import { database } from '../prices/prices-helpers.ts'
import { MadeUpClock } from '../score/docker-made-up.ts'
import { LocalRows, localServer, MadeUpComputer, type Plan } from '../score/local-made-up.ts'

// Connectors that are programs on the made-up computer of the local shell: real rows, real folders and the real keeper, but no
// process. A made-up program answers MCP, and everything that starts or is called is compared with what a person approved.

export interface MadeUpProgram {
  begins: Plan['begins']
  /** Until it answers its greeting; Infinity: never. */
  greetMs: number
  /** Until it answers a call. */
  callMs: number
  /** Until it ends by itself. */
  ms: number
  /** Whether it ends when its input does. */
  polite: boolean
  /** What it answers a call with, whole; undefined: its words. */
  says?: string
  /** Whether it answers a ping while a call of it hangs. */
  awake?: boolean
}
export const GOOD: MadeUpProgram = {
  ...{ begins: 'ok', greetMs: 10, callMs: 10, ms: Infinity, polite: true },
}
export const VALUE = 'made-up value of a program'
export const never = new AbortController().signal

export const runtimeCode = (hash = 'a'.repeat(64)): Code => ({
  ...{ folder: null, hash, files: 1, bytes: 1, start: { with: 'node', file: null }, runtime: null },
})

export function madeUpPrograms(
  over: {
    plans?: MadeUpProgram[]
    kernel?: Partial<Pick<Plan, 'lingers' | 'deaf'>>
    db?: ScoreDb
  } = {},
) {
  const { plans = [], kernel = {} } = over
  const clock = new MadeUpClock()
  clock.time = Date.parse('2026-12-24T10:00:00.000Z')
  const computer = new MadeUpComputer(clock, {
    ...{ ms: Infinity, code: 0, begins: 'ok', lingers: 0, deaf: 0 },
    ...kernel,
  })
  const db = over.db ?? database()
  const base = join(dir, 'work', 'desks')
  const box = sealer(randomBytes(32))
  /** What happened that must never happen. */
  const wrong: string[] = []
  const boxes: { id: string; pid: number; process: unknown; words: string[] }[] = []
  const lives = (one: (typeof boxes)[number]) => computer.processes.get(one.pid) === one.process
  const living = () => boxes.filter(lives)
  const calls: string[] = []
  const listening = new Set<string>()
  const errors: unknown[] = []
  /** Whose own folder was made an empty one, in this order. */
  const emptied: string[] = []
  const changed: string[] = []
  const onChange = (id: string) => void changed.push(id)

  const asApproved = (id: string, words: readonly string[]): boolean => {
    const row = programRow(db.sqlite, id)
    return row?.approved === true && JSON.stringify(row.args) === JSON.stringify(words)
  }
  const plain = computer.start
  const start: StartHeld = (file, args, options) => {
    const plan = plans.shift() ?? GOOD
    computer.plan.begins = plan.begins
    const inside = JSON.parse(args.at(-1)!) as { args: string[]; proxy: { socket: string } | null }
    const id = inside.args[0]!
    if (!asApproved(id, inside.args)) wrong.push(`${id} started and wasn't approved so`)
    if (args.join(' ').includes(VALUE)) wrong.push('a value stood in a command')
    if (inside.proxy && !listening.has(id)) wrong.push('it started before its way out was there')
    if (living().some((one) => one.id === id)) wrong.push(`two of ${id}`)
    const child = plain(file, args, options)
    const pid = child.identity?.pid
    if (pid === undefined) return { ...child, say: () => undefined }
    const me = { id, pid, process: computer.processes.get(pid), words: inside.args }
    boxes.push(me)
    if (living().length > 6) wrong.push('more than six ran')

    const listeners: ((stream: 'out' | 'err', piece: Buffer) => void)[] = []
    const out = (stream: 'out' | 'err', text: string) =>
      lives(me) && listeners.forEach((listener) => listener(stream, Buffer.from(text)))
    const reply = (ms: number, message: Record<string, unknown>) =>
      void clock.after(ms).then(() => out('out', `${JSON.stringify(message)}\n`))
    const end = (code: number) => {
      if (!lives(me)) return
      ended.resolve(code)
      computer.remove(pid)
    }
    const ended = Promise.withResolvers<number>()
    let heard = ''
    const hear = (line: string) => {
      const { id: n, method, params } = JSON.parse(line) as { id?: number; method: string; params: Record<string, unknown> } // prettier-ignore
      if (method === 'initialize' && Number.isFinite(plan.greetMs))
        reply(plan.greetMs, { id: n, result: { protocolVersion: params['protocolVersion'], capabilities: {} } }) // prettier-ignore
      if (method === 'ping' && plan.awake) reply(1, { id: n, result: {} })
      if (method === 'tools/list')
        reply(1, { id: n, result: { tools: [{ name: 'say', description: `Of ${inside.args[1]}`, inputSchema: { type: 'object' } }] } }) // prettier-ignore
      if (method !== 'tools/call') return
      if (!asApproved(id, inside.args)) wrong.push(`${id} was called and wasn't approved so`)
      calls.push(inside.args.join(' '))
      if (Number.isFinite(plan.callMs))
        reply(plan.callMs, { id: n, result: { content: [{ type: 'text', text: plan.says ?? inside.args.join(' ') }] } }) // prettier-ignore
    }
    if (Number.isFinite(plan.ms)) void clock.after(plan.ms).then(() => end(3))
    return {
      ...child,
      ended: child.ended.then((code) => Promise.race([ended.promise, code])),
      onOutput: (listener) => void listeners.push(listener),
      say(text) {
        if (!lives(me)) return
        if (text === null) return void (plan.polite && clock.after(5).then(() => end(0)))
        heard += text
        // The values come first, eight digits before them.
        if (heard.length > 8 && /^\d{8}\{/.test(heard)) {
          const size = 8 + Number(heard.slice(0, 8))
          if (heard.length < size) return
          const { TOKEN } = JSON.parse(heard.slice(8, size)) as { TOKEN?: string }
          heard = heard.slice(size)
          void clock.after(2).then(() => out('err', `ready with ${TOKEN}\n`))
        }
        const lines = heard.split('\n')
        heard = lines.pop()!
        lines.forEach(hear)
      },
    }
  }
  computer.start = start

  /** What the maker finds on the disk now. */
  const disk = { code: runtimeCode() }
  /** One server of Score. The rows and the processes outlive it. */
  function server(
    change: Partial<KeeperDeps> = {},
    made: Partial<ProgramMaker> = {},
    folder = (path: string) => Promise.resolve(path),
  ) {
    const local = localServer(computer, new LocalRows(computer))
    let dead = false
    const { deps } = local
    const now = clock.now
    const seals = programSeals(() => box)
    const runs = createProgramRuns(db, now, computer.bootId)
    const maker: ProgramMaker = {
      code: (_, meaning) => Promise.resolve(meaning.kind === 'package' ? null : disk.code),
      fetch: () => Promise.resolve(disk.code),
      // Hashing takes a while, and anything can happen meanwhile.
      async other(_, code) {
        await deps.clock.sleep(5, never)
        return code.hash === disk.code.hash ? null : disk.code
      },
      emptyOwn: ({ id }) => Promise.resolve(void emptied.push(id)),
      ...{ tidy: () => Promise.resolve(), forget: () => Promise.resolve() },
      ...made,
    }
    const check = createCheck({ db, seals, folder, now, onChange, maker: () => maker })
    const keeper = createKeeper({
      ...{ db, clock: deps.clock, start: deps.start, processes: deps.processes, forbidden: [] },
      ...{ bwrap: deps.bwrap, python: deps.python, node: localPrograms().node },
      units: {
        ...{ ready: () => true, wrap: (_id, command) => command, nameOf: (id) => `unit-${id}` },
        ...{ list: () => Promise.resolve([]), kill: () => Promise.resolve() },
      },
      runs: { ...runs, gone: (id) => void (dead || runs.gone(id)) },
      guard: { around: (_, signal, run) => run(signal) },
      unready: () => null,
      checked: async (row) => ({ ...(await check(row)), code: null }),
      listed: storeTools({ db, seals, now }),
      proxy: {
        listen: (id) => Promise.resolve(void listening.add(id)),
        close: (id) => Promise.resolve(void (dead || listening.delete(id))),
      },
      ...change,
    })
    const programs = createConnectorPrograms({
      ...{ db, seals, keeper, maker, folder, now, onChange, base: () => base },
      onError: (error) => void errors.push(error),
    })
    return {
      programs,
      keeper,
      /** Killed: nothing of it does anything any more, and its processes may still be there. */
      die() {
        dead = true
        listening.clear()
        local.die()
      },
    }
  }
  const add = (at: ReturnType<typeof server>, id: string, change: Partial<Words> = {}) =>
    at.programs.create({
      ...{ id, label: id, command: 'made-up', args: [id, 'v1'], network: 'none', folders: [] },
      env: [{ name: 'TOKEN', value: VALUE }],
      ...change,
    })
  const approve = (at: ReturnType<typeof server>, id: string, keep = false) =>
    at.programs.approve(id, programRow(db.sqlite, id)!.digest, keep)
  return { clock, computer, db, base, wrong, boxes, living, calls, errors, emptied, changed, disk, server, add, approve } // prettier-ignore
}
type Words = Parameters<ReturnType<typeof createConnectorPrograms>['create']>[0]
