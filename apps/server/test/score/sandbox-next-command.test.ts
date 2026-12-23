import fc from 'fast-check'
import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { childStart, processStart } from '../../src/runtimes/coding/proc.ts'
import { createDockerSandbox } from '../../src/runtimes/score/sandbox/docker-run.ts'
import { createLocalSandbox } from '../../src/runtimes/score/sandbox/local-run.ts'
import { MadeUpClock, MadeUpDocker, MadeUpRows, serverOn, shell } from './docker-made-up.ts'
import { folder } from './files-helpers.ts'
import { LocalRows, localServer, localShell, MadeUpComputer } from './local-made-up.ts'

// R3-9a, below the loop: a command that outlived its time limit still holds the workspace, so the next one of its run waits.

let work: string
beforeEach(() => void (work = folder('score-next-')))
afterEach(() => rmSync(work, { recursive: true, force: true }))

/** One kind of sandbox whose commands never end by themselves, and whose kills do nothing for a while. */
function docker(deafFor: number) {
  const clock = new MadeUpClock()
  const made = new MadeUpDocker(clock)
  made.program = () => ({ ms: Infinity, code: 0, output: [] })
  made.mode = (verb) => (verb === 'rm' && clock.time < deafFor ? 'error' : 'ok')
  const sandbox = createDockerSandbox(serverOn(made, new MadeUpRows(made)).deps)
  return {
    ...{ clock, sandbox, began: () => made.started.length },
    alive: () => [...made.containers.values()].filter((c) => c.state === 'running').length,
    ask: (runId: string) => sandbox.run(shell('work', { runId, timeoutMs: 1000 })),
    run: (runId: string, signal: AbortSignal) =>
      sandbox.run(shell('work', { runId, timeoutMs: 1000, signal })),
  }
}
function local(deaf: number) {
  const clock = new MadeUpClock()
  const plan = { ms: Infinity, code: 0, begins: 'ok' as const, lingers: 0, deaf }
  const computer = new MadeUpComputer(clock, plan)
  const sandbox = createLocalSandbox(localServer(computer, new LocalRows(computer)).deps)
  return {
    ...{ clock, sandbox, began: () => computer.began.length },
    alive: () => computer.began.filter((pid) => computer.processes.has(pid)).length,
    ask: (runId: string) => sandbox.run(localShell(work, 'work', { runId, timeoutMs: 1000 })),
    run: (runId: string, signal: AbortSignal) =>
      sandbox.run(localShell(work, 'work', { runId, timeoutMs: 1000, signal })),
  }
}

test('R3-9a: after a time limit no command of the run starts while the last one may still be there; another run’s does', async () => {
  let refused = 0
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(
        fc.integer({ min: 0, max: 60_000 }).map((ms) => () => docker(ms)),
        fc.integer({ min: 0, max: 9 }).map((kills) => () => local(kills)),
      ),
      fc.array(fc.integer({ min: 0, max: 20_000 }), { minLength: 1, maxLength: 5 }),
      async (make, waits) => {
        const { clock, ask, alive, began, sandbox } = make()
        expect((await clock.until(ask('run'))).kind).toBe('timeout')
        for (const ms of waits) {
          await clock.pass(ms)
          const [there, before] = [alive(), began()]
          const { kind } = await clock.until(ask('run'))
          if (there > 0) {
            refused += 1
            expect([kind, began()]).toEqual(['unavailable', before])
          }
          // Never two of one run.
          expect(alive()).toBeLessThanOrEqual(1)
        }
        const before = began()
        expect((await clock.until(ask('other'))).kind).toBe('timeout')
        expect(began()).toBe(before + 1)
        // Once it is gone the run may go on.
        await clock.pass(300_000)
        expect(alive()).toBe(0)
        expect((await clock.until(ask('run'))).kind).toBe('timeout')
        sandbox.close()
      },
    ),
    { numRuns: 40 },
  )
  expect(refused).toBeGreaterThan(5)
}, 60_000)

test('R3-4k: commands of one run in one folder go one after another; other runs and folders don’t wait', async () => {
  const reached = { sideBySide: 0, waited: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({
          runId: fc.constantFrom('a', 'b'),
          folder: fc.constantFrom('/work/one', '/work/two'),
          ms: fc.integer({ min: 1, max: 500 }),
        }),
        { minLength: 2, maxLength: 7 },
      ),
      async (asked) => {
        const clock = new MadeUpClock()
        const made = new MadeUpDocker(clock)
        const running = (id?: string) =>
          [...made.containers.values()]
            .filter((c) => c.state === 'running' && c.id !== id)
            .map((c) => String(c.args.at(-1)))
        made.program = ({ args }) => ({ ms: Number(String(args.at(-1)).split(' ')[2]), code: 0, output: [] }) // prettier-ignore
        const order: string[] = []
        made.onStart = (id) => {
          const command = String(made.containers.get(id)!.args.at(-1))
          const lane = (text: string) => text.split(' ').slice(0, 2).join(' ')
          expect(running(id).map(lane)).not.toContain(lane(command))
          if (running(id).length > 0) reached.sideBySide += 1
          order.push(command)
        }
        const sandbox = createDockerSandbox(serverOn(made, new MadeUpRows(made)).deps)
        const commands = asked.map(({ runId, folder: at, ms }, i) => `${runId} ${at} ${ms} ${i}`)
        const ends = asked.map(({ runId, folder: at }, i) =>
          sandbox.run(
            shell(commands[i]!, {
              runId,
              place: { sandbox: 'docker', network: false, folder: at },
            }),
          ),
        )
        for (const { kind } of await clock.until(Promise.all(ends))) expect(kind).toBe('exited')
        for (const runId of ['a', 'b'])
          for (const at of ['/work/one', '/work/two']) {
            const own = (list: string[]) =>
              list.filter((text) => text.startsWith(`${runId} ${at} `))
            expect(own(order)).toEqual(own(commands))
            if (own(order).length > 1) reached.waited += 1
          }
        sandbox.close()
      },
    ),
    { numRuns: 40 },
  )
  expect(Math.min(...Object.values(reached))).toBeGreaterThan(10)
}, 60_000)

test('a command that waits for the one before it ends at once with Stop, or with its own signal, and never starts', async () => {
  for (const { clock, ask, began, sandbox, run } of [docker(0), local(0)]) {
    const first = ask('run')
    const own = new AbortController()
    const [second, third] = [run('run', own.signal), ask('run')]
    await clock.pass(100)
    expect(began()).toBe(1)
    own.abort()
    expect((await second).kind).toBe('stopped')
    const time = clock.time
    const ends = clock.until(Promise.all([first, third]))
    expect(await clock.until(sandbox.stop('run'))).toBe('stopped')
    expect((await ends).map(({ kind }) => kind)).toEqual(['stopped', 'stopped'])
    // Before the first one's time limit of a second.
    expect(clock.time - time).toBeLessThan(900)
    expect(began()).toBe(1)
    sandbox.close()
  }
})

test('R3-14b: a number that was given to a stranger before Score read it is never killed', async () => {
  const clock = new MadeUpClock()
  const plan = { ms: 50, code: 0, begins: 'ok' as const, lingers: 0, deaf: 0 }
  const computer = new MadeUpComputer(clock, plan)
  const { deps } = localServer(computer, new LocalRows(computer))
  const strangers: number[] = []
  const sandbox = createLocalSandbox({
    ...deps,
    start(...call) {
      const child = deps.start(...call)
      return {
        ...child,
        onStatus: (listener) =>
          child.onStatus((text) => {
            const inside = Number(/"child-pid": (\d+)/.exec(text)?.[1])
            if (strangers.length === 0) {
              // The command is over, and another program has its number.
              computer.remove(inside)
              strangers.push(computer.add(inside))
            }
            listener(text)
          }),
      }
    },
  })
  await clock.until(sandbox.run(localShell(work, 'work')))
  await clock.pass(120_000)
  expect(strangers).toHaveLength(1)
  expect(computer.processes.has(strangers[0]!)).toBe(true)
})

test('the start of a process is told only for a child of the one that is asked about', () => {
  expect(childStart(process.pid, process.ppid)).toBe(processStart(process.pid))
  expect(childStart(process.pid, process.pid)).toBeNull()
  expect(childStart(process.ppid, process.pid)).toBeNull()
})
