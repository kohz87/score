import fc from 'fast-check'
import { expect, test } from 'vitest'
import { cleanUp } from '../../src/runtimes/score/sandbox/cleanup.ts'
import { createDockerSandbox } from '../../src/runtimes/score/sandbox/docker-run.ts'
import type { SandboxEnd } from '../../src/runtimes/score/tools/sandbox.ts'
import {
  INSTALLATION,
  MadeUpClock,
  MadeUpDocker,
  MadeUpRows,
  serverOn,
  shell,
  type Mode,
  type Verb,
} from './docker-made-up.ts'

// R3-4a and R3-4b: cut the runner anywhere, then clean up.

const mode = fc.constantFrom<Mode>('ok', 'ok', 'ok', 'error', 'hang', 'silent', 'lost')
const plan = fc.record({
  latencies: fc.array(fc.integer({ min: 0, max: 40 }), { minLength: 1, maxLength: 12 }),
  create: mode,
  start: mode,
  rm: mode,
  container: mode,
  programMs: fc.oneof(fc.integer({ min: 0, max: 100 }), fc.constant(Infinity)),
  code: fc.constantFrom(0, 1, 125, 137),
  timeoutMs: fc.integer({ min: 1, max: 200 }),
  stopAt: fc.option(fc.integer({ min: 0, max: 200 })),
  closedAt: fc.option(fc.integer({ min: 0, max: 200 })),
})
type Plan = typeof plan extends fc.Arbitrary<infer T> ? T : never

function world(p: Plan) {
  const clock = new MadeUpClock()
  const docker = new MadeUpDocker(clock)
  const rows = new MadeUpRows(docker)
  let n = 0
  docker.latency = () => p.latencies[n++ % p.latencies.length]!
  docker.mode = (verb: Verb) =>
    verb === 'create' || verb === 'start' || verb === 'rm' || verb === 'container' ? p[verb] : 'ok'
  docker.program = () => ({ ms: p.programMs, code: p.code, output: [] })
  const unstored: string[] = []
  docker.onStart = (id) => {
    if (!rows.open().some((row) => row.containerId === id)) unstored.push(id)
  }
  const running = () => [...docker.containers.values()].filter((c) => c.state === 'running')
  return { clock, docker, rows, unstored, running }
}

test('a server that dies anywhere leaves nothing running once the next one has cleaned up', async () => {
  const cut = fc.oneof(
    fc.integer({ min: 0, max: 200 }),
    fc.constantFrom('before the row' as const, 'after the row' as const),
  )
  await fc.assert(
    fc.asyncProperty(plan, cut, async (p, at) => {
      const { clock, docker, rows, unstored, running } = world(p)
      const first = serverOn(docker, rows, {
        runIsOpen: () => p.closedAt === null || clock.time < p.closedAt,
      })
      const { made } = first.deps.store
      first.deps.store.made = (row) => {
        if (at === 'before the row') first.die()
        made(row)
        if (at === 'after the row') first.die()
      }
      const sandbox = createDockerSandbox(first.deps)
      void sandbox.run(shell('work', { timeoutMs: p.timeoutMs }))
      if (p.stopAt !== null)
        void clock.after(p.stopAt).then(() => sandbox.stop('run').catch(() => undefined))
      await clock.pass(typeof at === 'number' ? at : 300)
      first.die()

      docker.mode = () => 'ok'
      // Another installation's container is on the same computer.
      const foreign = docker.start(
        'docker',
        ['create', '--label', 'score.installation=ffffffffffffffff', 'image'],
        { env: {} },
      )
      await clock.until(foreign.ended)
      const second = serverOn(docker, rows)
      const { blocked, listed } = await clock.until(cleanUp(second.deps))
      expect(listed()).toBe(true)
      expect([...blocked]).toEqual([])
      expect(rows.open()).toEqual([])
      expect(running()).toEqual([])
      const startedBefore = docker.started.length
      // What was on its way to Docker arrives.
      await clock.pass(100_000)
      expect(docker.started).toHaveLength(startedBefore)
      expect(running()).toEqual([])
      expect(unstored).toEqual([])
      const others = [...docker.containers.values()].filter(
        (c) => !c.args.includes(`score.installation=${INSTALLATION}`),
      )
      expect(others).toHaveLength(1)
    }),
    { numRuns: 150 },
  )
}, 60_000)

test('a run says only what is true, and in the end nothing of it is left', async () => {
  await fc.assert(
    fc.asyncProperty(plan, async (p) => {
      const { clock, docker, rows, unstored, running } = world(p)
      const { deps } = serverOn(docker, rows, {
        runIsOpen: () => p.closedAt === null || clock.time < p.closedAt,
      })
      const sandbox = createDockerSandbox(deps)
      const run = sandbox.run(shell('work', { timeoutMs: p.timeoutMs }))
      const stop =
        p.stopAt === null
          ? undefined
          : clock
              .after(p.stopAt)
              .then(() => sandbox.stop('run'))
              .then((outcome) => ({
                outcome,
                running: running().length,
                started: docker.started.length,
              }))
      const end: SandboxEnd = await clock.until(run)
      if (end.kind === 'unavailable') expect(docker.started).toEqual([])
      if (end.kind === 'exited') expect(end.code).toBe(p.code)
      const stopped = stop && (await clock.until(stop))
      docker.mode = () => 'ok'
      await clock.pass(120_000)
      if (stopped?.outcome === 'stopped') {
        expect(stopped.running).toBe(0)
        // One that wasn't begun yet when Stop was answered may only be the start of nothing.
        expect(docker.started).toHaveLength(stopped.started)
      }
      expect(rows.open()).toEqual([])
      expect(running()).toEqual([])
      // Also none that was made without an answer (R3-4g).
      expect(docker.containers.size).toBe(0)
      expect(unstored).toEqual([])
    }),
    { numRuns: 200 },
  )
}, 60_000)

test('a Docker that doesn’t answer holds the start up for 10 seconds, then only its agents', async () => {
  const clock = new MadeUpClock()
  const docker = new MadeUpDocker(clock)
  const rows = new MadeUpRows(docker)
  docker.program = () => ({ ms: Infinity, code: 0, output: [] })
  const first = serverOn(docker, rows)
  void createDockerSandbox(first.deps).run(shell('sleep 1d'))
  await clock.pass(50)
  first.die()
  docker.mode = () => 'hang'
  const before = clock.time
  const { blocked, listed } = await clock.until(cleanUp(serverOn(docker, rows).deps))
  expect(clock.time - before).toBeLessThanOrEqual(10_000)
  expect([...blocked]).toEqual(['builder'])
  expect(listed()).toBe(false)
  docker.mode = () => 'ok'
  await clock.pass(60_000)
  expect(listed()).toBe(true)
  expect(rows.open()).toEqual([])
  expect(docker.containers.size).toBe(0)
})

test('a later try of the clean-up leaves the containers alone that were made since', async () => {
  const clock = new MadeUpClock()
  const docker = new MadeUpDocker(clock)
  const rows = new MadeUpRows(docker)
  const old = docker.start('docker', ['create', '--label', `score.installation=${INSTALLATION}`], {
    env: {},
  })
  await clock.until(old.ended)
  docker.mode = (verb) => (verb === 'rm' ? 'error' : 'ok')
  docker.program = () => ({ ms: Infinity, code: 0, output: [] })
  const { deps } = serverOn(docker, rows)
  const { listed } = await clock.until(cleanUp(deps))
  const sandbox = createDockerSandbox({ ...deps, leftoversListed: listed })
  void sandbox.run(shell('sleep 1d', { timeoutMs: 600_000 }))
  await clock.pass(100)
  docker.mode = () => 'ok'
  await clock.pass(120_000)
  expect([...docker.containers.values()].map((c) => c.state)).toEqual(['running'])
  expect(await clock.until(sandbox.stop('run'))).toBe('stopped')
})
