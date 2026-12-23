import fc from 'fast-check'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as realWait } from 'node:timers/promises'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import type { FolderWatch } from '../../src/runtimes/score/made-files/watch.ts'
import { cleanUp } from '../../src/runtimes/score/sandbox/cleanup.ts'
import { createDockerSandbox } from '../../src/runtimes/score/sandbox/docker-run.ts'
import { createFakeSandbox } from '../../src/runtimes/score/sandbox/fake-sandbox.ts'
import { createLocalSandbox } from '../../src/runtimes/score/sandbox/local-run.ts'
import { createSandboxStore } from '../../src/runtimes/score/sandbox/sandbox-store.ts'
import type { SandboxOwner, SandboxRequest } from '../../src/runtimes/score/tools/sandbox.ts'
import { liveSandboxes } from '../../src/start-server-score-sandboxes.ts'
import { defaultRootPolicy } from '../../src/workspace/policy.ts'
import { insertRow } from '../db-helpers.ts'
import { migrated, NOW, storeRun } from '../engines/engines-helpers.ts'
import {
  INSTALLATION,
  MadeUpClock,
  MadeUpDocker,
  MadeUpRows,
  serverOn,
  shell,
  type Mode,
} from './docker-made-up.ts'
import { LocalRows, localServer, localShell, MadeUpComputer } from './local-made-up.ts'
import { madeUpLive } from './tools-live-helpers.ts'

// RT.U4-1: a sandbox belongs to a run or to a command that a person started in Code, and is the same one for both.

const PERSON: SandboxOwner = { codeCommandId: 'command' }
const FOLDER = 'ab'.repeat(32)
beforeEach(() => {
  vi.stubEnv('DOCKER_HOST', undefined)
  vi.stubEnv('XDG_RUNTIME_DIR', undefined)
})
afterEach(() => vi.unstubAllEnvs())

const storeCommand = (db: ScoreDb, id: string) =>
  insertRow(db.sqlite, 'code_commands', {
    ...{ id, folder: FOLDER, ref: 'agent:builder', kind: 'terminal', command: 'ls' },
    ...{ state: 'running', created_at: NOW, started_at: NOW },
  })
const world = () => {
  const clock = new MadeUpClock()
  const docker = new MadeUpDocker(clock)
  return { clock, docker, rows: new MadeUpRows(docker) }
}

test('Docker is asked for the same box, word for word, whoever it is for (U4-1c)', async () => {
  const name = fc.stringMatching(/^[a-zA-Z0-9 ._-]{1,12}$/).filter((part) => !/^\.+$/.test(part))
  await fc.assert(
    fc.asyncProperty(
      fc.array(name, { minLength: 1, maxLength: 4 }),
      fc.string({ unit: 'binary', maxLength: 60 }).filter((text) => !text.includes('\0')),
      fc.boolean(),
      fc.integer({ min: 1, max: 300 }),
      async (names, command, files, timeoutMs) => {
        const calls = async (owner: SandboxOwner) => {
          const { clock, docker, rows } = world()
          docker.program = () => ({ ms: 100, code: 3, output: [['out', Buffer.from('said')]] })
          const request: Partial<SandboxRequest> = {
            ...{ for: owner, timeoutMs },
            place: { sandbox: 'docker', network: false, folder: `/${names.join('/')}` },
            ...(files
              ? { program: { kind: 'files', request: { op: 'stat', path: command || 'a' } } }
              : {}),
          }
          const sandbox = createDockerSandbox(serverOn(docker, rows).deps)
          const end = await clock.until(sandbox.run(shell(command, request)))
          const [container] = docker.started
          const own = [...rows.rows.values()][0]!
          // Only the two ids are new each time.
          const said = JSON.stringify(docker.calls)
            .replaceAll(own.id, '<id>')
            .replaceAll(container!, '<container>')
          return { end, said, took: clock.time }
        }
        const [run, person] = [await calls({ runId: 'r', agentId: 'builder' }), await calls(PERSON)]
        expect(person).toEqual(run)
        expect(run.said).toContain('"--network","none"')
      },
    ),
    { numRuns: 60 },
  )
})

test('a person’s command runs in Docker without network, while it is to run, or not at all', async () => {
  const { clock, docker, rows } = world()
  const sandbox = createDockerSandbox(serverOn(docker, rows).deps)
  const place = { sandbox: 'docker' as const, network: false, folder: '/work/example' }
  const online = shell('ls', { for: PERSON, place: { ...place, network: true } })
  expect(await clock.until(sandbox.run(online))).toEqual({ kind: 'unavailable' })
  expect(docker.calls).toEqual([])
  // The same for a run is as it was.
  const ofRun = shell('ls', { place: { ...place, network: true } })
  expect((await clock.until(sandbox.run(ofRun))).kind).toBe('exited')

  const computer = new MadeUpComputer(clock, { ms: 1, code: 0, begins: 'ok', lingers: 0, deaf: 0 })
  const local = createLocalSandbox(localServer(computer, new LocalRows(computer)).deps)
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'score-owner-')))
  try {
    const here = await clock.until(local.run(localShell(folder, 'ls', { for: PERSON })))
    expect(here).toEqual({ kind: 'unavailable' })
    expect([computer.commands, computer.began]).toEqual([[], []])
    expect((await clock.until(local.run(localShell(folder, 'ls')))).kind).toBe('exited')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }

  const fake = createFakeSandbox(clock)
  const kinds = [shell('ls', { for: PERSON }), online, localShell('/w', 'ls', { for: PERSON })]
  const ends = await Promise.all(kinds.map((request) => fake.run(request)))
  expect(ends.map(({ kind }) => kind)).toEqual(['exited', 'unavailable', 'unavailable'])

  // It was stopped, or its row is gone: asked about itself, not about a run that has the same id.
  const before = docker.started.length
  const asked: string[] = []
  const closed = serverOn(docker, rows, { commandIsOpen: (id) => (asked.push(id), false) }).deps
  const late = await clock.until(createDockerSandbox(closed).run(shell('ls', { for: PERSON })))
  expect([late.kind, asked, docker.started.length]).toEqual(['stopped', ['command'], before])
  expect(docker.containers.size).toBe(0)
})

test('Stop and the wait after a time limit never mix up a run and a command with the same id', async () => {
  const { clock, docker, rows } = world()
  docker.program = () => ({ ms: Infinity, code: 0, output: [] })
  const looked: SandboxRequest[] = []
  const watch: FolderWatch = {
    around: (request, start) => (looked.push(request), start()),
    close: () => undefined,
  }
  const sandbox = createDockerSandbox(serverOn(docker, rows, { watch }).deps)
  const same = { codeCommandId: 'run' }
  const run = sandbox.run(shell('a'))
  const person = sandbox.run(shell('b', { for: same }))
  await clock.pass(100)
  // Neither waits for the other, though they are in one folder.
  expect(docker.started).toHaveLength(2)
  // Which files it changed is written down for an agent's step only.
  expect(looked.map((request) => request.for.runId)).toEqual(['run'])
  expect(await clock.until(sandbox.stopCommand('run'))).toBe('stopped')
  expect((await person).kind).toBe('stopped')
  expect(rows.open().map(({ runId }) => runId)).toEqual(['run'])
  expect(await clock.until(sandbox.stopCommand('nobody'))).toBe('stopped')

  // One of a person that can't be ended holds up only itself, not the run of that id (in another folder: here one goes on).
  const elsewhere = { sandbox: 'docker' as const, network: false, folder: '/work/other' }
  docker.mode = (verb) => (verb === 'rm' ? 'error' : 'ok')
  const late = await clock.until(sandbox.run(shell('b', { for: same, timeoutMs: 10 })))
  expect(late.kind).toBe('timeout')
  expect((await clock.until(sandbox.run(shell('b', { for: same })))).kind).toBe('unavailable')
  const next = sandbox.run(shell('c', { place: elsewhere, timeoutMs: 10 }))
  expect((await clock.until(next)).kind).toBe('timeout')
  expect(await clock.until(sandbox.stopCommand('run'))).toBe('unconfirmed')
  docker.mode = () => 'ok'
  expect(await clock.until(sandbox.stop('run'))).toBe('stopped')
  expect((await run).kind).toBe('stopped')
  await clock.pass(120_000)
  expect(rows.open()).toEqual([])

  const fake = createFakeSandbox(clock)
  const [asleep, awake] = [
    fake.run(shell('sleep 100', { for: same })),
    fake.run(shell('sleep 100')),
  ]
  expect(await fake.stopCommand('run')).toBe('stopped')
  expect((await asleep).kind).toBe('stopped')
  expect(await fake.stop('run')).toBe('stopped')
  expect((await awake).kind).toBe('stopped')
})

test('whatever ran when the server died, for runs and for people, is gone after the next start; only agents wait', async () => {
  const db = migrated()
  const seen = { agentsHeld: 0, onlyPeopleLeft: 0 }
  let n = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({
          who: fc.constantFrom('builder', 'reviewer', null),
          at: fc.integer({ min: 0, max: 60 }),
          ms: fc.constantFrom(5, 50, Infinity),
        }),
        { minLength: 1, maxLength: 6 },
      ),
      fc.integer({ min: 0, max: 100 }),
      fc.constantFrom<Mode>('ok', 'error', 'hang', 'silent'),
      fc.constantFrom<Mode>('ok', 'hang'),
      async (asked, diesAt, removing, after) => {
        const { clock, docker, rows } = world()
        const store = createSandboxStore(db, () => Date.parse(NOW) + clock.time)
        const first = serverOn(docker, rows)
        const alive = first.deps.store.made
        // The real rows, beside the made-up ones, which refuse to call a container gone that is there.
        const both = {
          ...store,
          gone: (id: string) => (rows.gone(id), store.gone(id)),
        }
        docker.mode = (verb) => (verb === 'rm' ? removing : 'ok')
        docker.program = ({ args }) => ({ ms: Number(args.at(-1)), code: 0, output: [] })
        const unstored: string[] = []
        docker.onStart = (id) => {
          if (!store.open().some(({ containerId }) => containerId === id)) unstored.push(id)
        }
        const sandbox = createDockerSandbox({
          ...first.deps,
          store: { ...both, made: (row) => (alive(row), store.made(row)) },
        })
        for (const { who, at, ms } of asked) {
          const id = `mix-${(n += 1)}`
          if (who === null) storeCommand(db, id)
          else storeRun(db, id, who, 'score')
          const owner = who === null ? { codeCommandId: id } : { runId: id, agentId: who }
          void clock.after(at).then(() => sandbox.run(shell(String(ms), { for: owner })))
        }
        await clock.pass(diesAt)
        first.die()

        docker.mode = () => after
        const left = store.open()
        const agents = new Set(left.flatMap(({ agentId }) => agentId ?? []))
        const second = serverOn(docker, rows)
        const { blocked, listed } = await clock.until(cleanUp({ ...second.deps, store: both }))
        if (after === 'ok') expect([listed(), [...blocked], store.open()]).toEqual([true, [], []])
        else {
          expect(blocked).toEqual(agents)
          expect(store.openAgents()).toEqual(agents)
          seen.agentsHeld += Number(agents.size > 0)
          seen.onlyPeopleLeft += Number(agents.size === 0 && left.length > 0)
          docker.mode = () => 'ok'
          await clock.pass(120_000)
        }
        await clock.pass(100_000)
        expect(store.open()).toEqual([])
        expect(docker.containers.size).toBe(0)
        expect(unstored).toEqual([])
      },
    ),
    { numRuns: 80 },
  )
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(2)
}, 60_000)

test('a box that a person’s command left, and a Docker that hangs, keep the start and the agents waiting for nothing', async () => {
  const db = migrated()
  storeRun(db, 'run-1', 'builder', 'score')
  storeCommand(db, 'c1')
  const box = { id: 'left', kind: 'docker', container_id: 'c'.repeat(64), created_at: NOW }
  insertRow(db.sqlite, 'score_sandboxes', { ...box, code_command_id: 'c1' })
  const start = async () => {
    const errors: unknown[] = []
    const made = madeUpLive({ db, ingest: undefined as never })
    const { clock, docker, programs, home, workspace } = made
    docker.mode = () => 'hang'
    const live = liveSandboxes({
      ...{ db, home, clock, programs, installationId: INSTALLATION },
      policy: defaultRootPolicy([home]),
      onError: (error) => void errors.push(error),
    })
    const began = clock.time
    const cleaned = live.cleanUp()
    // What waits for no answer of Docker is done without the made-up time; the real disk under it may take its time.
    await Promise.race([cleaned, realWait(1000)])
    await clock.until(Promise.race([cleaned, clock.after(10)]))
    return { live, clock, docker, workspace, waited: clock.time - began >= 10, errors }
  }
  const person = await start()
  expect(person.waited).toBe(false)
  expect(createSandboxStore(db, () => 0).openAgents()).toEqual(new Set())
  person.live.close()

  // An agent's does, as before.
  insertRow(db.sqlite, 'score_sandboxes', { ...box, id: 'own', container_id: 'd'.repeat(64), run_id: 'run-1', agent_id: 'builder' }) // prettier-ignore
  const agent = await start()
  expect(agent.waited).toBe(true)

  // Docker answers again: both are gone, and a stored command runs while its row says so.
  const { live, clock, docker, workspace } = agent
  docker.mode = () => 'ok'
  await clock.pass(120_000)
  expect(createSandboxStore(db, () => 0).open()).toEqual([])
  const place = { sandbox: 'docker' as const, network: false, folder: workspace }
  const ask = () => clock.until(live.sandbox.run(shell('ls', { for: { codeCommandId: 'c1' }, place }))) // prettier-ignore
  expect((await ask()).kind).toBe('exited')
  const last = db.sqlite.prepare('SELECT run_id, agent_id, code_command_id FROM score_sandboxes ORDER BY rowid DESC') // prettier-ignore
  expect(last.get()).toEqual({ run_id: null, agent_id: null, code_command_id: 'c1' })
  docker.program = () => ({ ms: Infinity, code: 0, output: [] })
  const before = docker.started.length
  const running = live.sandbox.run(shell('sleep', { for: { codeCommandId: 'c1' }, place }))
  // The real folder is looked at first, which this clock knows nothing of.
  while (docker.started.length === before) await clock.pass(5)
  expect(await clock.until(live.stopCommand('c1'))).toBe('stopped')
  expect((await running).kind).toBe('stopped')
  db.sqlite.exec("UPDATE code_commands SET state = 'lost', ended_at = 'x'")
  const begun = docker.started.length
  expect((await ask()).kind).toBe('stopped')
  expect(docker.started).toHaveLength(begun)
  expect(agent.errors).toEqual([])
  live.close()
})
