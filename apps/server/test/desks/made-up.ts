import { linkSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Duplex } from 'node:stream'
import { createDesks, type DesksDeps } from '../../src/desks/desks.ts'
import type { DeskRow, DeskStore } from '../../src/desks/desk-store.ts'
import { localPrograms } from '../../src/runtimes/confine/open-bound.ts'
import { MadeUpClock } from '../score/docker-made-up.ts'
import { LocalRows, localServer, MadeUpComputer, type Plan } from '../score/local-made-up.ts'

// Made-up boxes on the made-up computer of the local shell: each says "ready", ends or doesn't, and leaves its sockets.

export interface BoxPlan {
  begins: Plan['begins']
  /** Until it says "ready"; Infinity: never. */
  readyMs: number
  /** Until a program in it ends; Infinity: when it is stopped. */
  ms: number
  code: 0 | 10 | 11 | 12 | 13 | 137
  /** How long it takes to a quiet end; Infinity: it doesn't listen. */
  quietMs: number
}
export const GOOD: BoxPlan = {
  begins: 'ok',
  readyMs: 100,
  ms: Infinity,
  code: 12,
  quietMs: 20,
}

/** One real socket for all: a second name is enough to be one. */
export async function realSocket(folder: string) {
  const path = join(folder, 'socket')
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(path, resolve))
  return { path, close: () => server.close() }
}

export const shortFolder = () => realpathSync(mkdtempSync(join(tmpdir(), 'd-')))

/** What connecting to a socket gives that nobody listens at any more. */
export function refusedLine(): Socket {
  const line = new Duplex({ read: () => undefined, write: (_chunk, _encoding, done) => done() })
  line.destroy(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))
  return line as Socket
}

interface Started {
  desk: string
  pid: number
  process: unknown
  /** Its own folder on this computer. */
  box: string
  plan: BoxPlan
  end(code: number): void
}

export function madeUpWorld(
  socket: string,
  plans: BoxPlan[] = [],
  kernel: Partial<Pick<Plan, 'lingers' | 'deaf'>> = {},
) {
  const clock = new MadeUpClock()
  const computer = new MadeUpComputer(clock, {
    ...{ ms: Infinity, code: 0, begins: 'ok', lingers: 0, deaf: 0 },
    ...kernel,
  })
  const base = shortFolder()
  const rootAt = (pid: number) => join(base, 'seen', String(pid))
  const rows = new LocalRows(computer)
  const started: Started[] = []
  const wrong: string[] = []
  // By the process, not by its number, which somebody else may have by now.
  const lives = (box: Started) => computer.processes.get(box.pid) === box.process
  const running = () => started.filter((box) => computer.began.includes(box.pid) && lives(box))

  const plain = computer.start
  computer.start = (file, args, options) => {
    const plan = plans.shift() ?? GOOD
    Object.assign(computer.plan, { begins: plan.begins })
    const inside = JSON.parse(args.at(-1)!) as { control: string; screen: { makes: string[] }; end: string; proxy: { socket: string } } // prettier-ignore
    const box = dirname(inside.proxy.socket)
    let say: (stream: 'out' | 'err', piece: Buffer) => void = () => undefined
    let end: (code: number) => void = () => undefined
    const code = new Promise<number>((resolve) => (end = resolve))
    const child = plain(file, args, options)
    const pid = child.identity?.pid
    if (pid === undefined) return child
    const me: Started = {
      ...{ desk: box.split('/').at(-2)!, pid, process: computer.processes.get(pid), box, plan },
      end(why) {
        if (!lives(me)) return
        end(why)
        computer.remove(pid)
      },
    }
    started.push(me)
    begins.set(pid, () => {
      void clock.after(plan.readyMs).then(() => {
        if (!lives(me)) return
        // A desktop has them in its own memory, seen under the box.
        const root = dirname(inside.control) === box ? '' : rootAt(pid)
        for (const path of [inside.screen.makes[0]!, inside.control, inside.end]) {
          if (root) mkdirSync(dirname(root + path), { recursive: true })
          linkSync(socket, root + path)
        }
        say('out', Buffer.from('ready\n'))
      })
      if (Number.isFinite(plan.ms)) void clock.after(plan.ms).then(() => me.end(plan.code))
    })
    // Its own code when it had one, else that of the kill.
    const ended = child.ended.then((exit) => Promise.race([code, Promise.resolve(exit)]))
    return { ...child, ended, onOutput: (listener) => void (say = listener) }
  }
  const begins = new Map<number, () => void>()
  computer.onBegin = (pid) => {
    const me = started.find((box) => box.pid === pid)!
    if (!rows.open().some((row) => row.process.pid === pid)) wrong.push('it ran before its row')
    if (running().length > 3) wrong.push('more than three ran')
    if (running().filter((box) => box.desk === me.desk).length > 1) wrong.push('two of one desk')
    begins.get(pid)!()
  }

  const inUse = new Set<string>()
  const listening = new Set<string>()
  const logged: string[] = []
  /** One server of Score. The rows, the folders and the processes outlive it. */
  function server(change: Partial<DesksDeps> = {}) {
    const local = localServer(computer, rows)
    const { deps } = local
    let dead = false
    // Its proxy ends with it.
    const die = () => {
      dead = true
      listening.clear()
      local.die()
    }
    const store: DeskStore = {
      made({ id, desk, process }: DeskRow) {
        if (rows.open().some((row) => row.runId === desk)) throw new Error('score_desks_open')
        deps.store.made({ id, runId: desk, agentId: desk, process })
      },
      gone: (id) => deps.store.gone(id),
      open: () =>
        rows.open().map(({ id, runId, process, bootId }) => ({ id, desk: runId, process, bootId })),
    }
    const desks = createDesks({
      ...{ start: deps.start, processes: deps.processes, clock: deps.clock, store },
      ...{ bwrap: deps.bwrap, python: deps.python, forbidden: [] },
      programs: { node: localPrograms().node, screen: '/usr/bin/env', browser: '/usr/bin/env' },
      units: {
        ...{ ready: () => true, wrap: (_id, command) => command, nameOf: (id) => `unit-${id}` },
        ...{ list: () => Promise.resolve([]), kill: () => Promise.resolve() },
      },
      base: () => base,
      probed: () => ({ ready: true, reason: null }),
      sharedAllowed: () => true,
      inUse: (id) => inUse.has(id),
      proxy: {
        listen(id, path) {
          if (dead) return new Promise(() => undefined)
          linkSync(socket, path)
          listening.add(id)
          return Promise.resolve()
        },
        close: (id) => (listening.delete(id), Promise.resolve()),
      },
      askToEnd(path) {
        const box = started.findLast((one) => join(dirname(one.box), 'sockets', 'end.sock') === path)! // prettier-ignore
        if (Number.isFinite(box.plan.quietMs))
          void clock.after(box.plan.quietMs).then(() => box.end(0))
      },
      rootOf: ({ processes }) => rootAt(processes[0]!.pid),
      log: (text) => void logged.push(text),
      ...change,
    })
    return { desks, die }
  }
  return { ...{ clock, computer, rows, base, started, lives, running, wrong, inUse, listening, logged }, server } // prettier-ignore
}

/** A folder with made-up programs for `desk.mjs`. */
export function programs(files: Record<string, string>): string {
  const folder = shortFolder()
  mkdirSync(join(folder, 'box'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text)
  return folder
}
export const never = new AbortController().signal
