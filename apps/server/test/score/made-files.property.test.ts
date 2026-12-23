import fc from 'fast-check'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { commandFiles } from '../../src/domain/exchanges/command-files.ts'
import { COMMAND_FILES } from '../../src/runtimes/score/made-files/record.ts'
import { createFolderWatch } from '../../src/runtimes/score/made-files/watch.ts'
import { createDockerSandbox } from '../../src/runtimes/score/sandbox/docker-run.ts'
import { LOOK_LIMITS, type LookLimits } from '../../src/workspace/folder-look.ts'
import { MadeUpClock, MadeUpDocker, MadeUpRows, serverOn, shell } from './docker-made-up.ts'
import { AT, copyOf, engineSuite } from './engine-helpers.ts'

// U22-d to U22-f: whatever becomes of a command, its files are written down for its own run, on a made-up Docker whose
// commands write real files.

engineSuite()
let folder: string
beforeEach(() => {
  folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'score-made-')))
})
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }))

function world(limits: LookLimits = LOOK_LIMITS) {
  const { db } = copyOf()
  const clock = new MadeUpClock()
  const docker = new MadeUpDocker(clock)
  const errors: unknown[] = []
  const watch = createFolderWatch({ db, clock, limits, onError: (error) => errors.push(error) })
  const sandbox = createDockerSandbox(serverOn(docker, new MadeUpRows(docker), { watch }).deps)
  const seen = new Set<string>()
  const ask = (runId: string, step: number, command: string, change = {}) => {
    if (!seen.has(runId))
      db.sqlite
        .prepare(
          "INSERT INTO runs (id, profile, session_id, origin, runtime, status, started_at, updated_at) VALUES (?, 'builder', ?, 'score', 'score', 'running', ?, ?)",
        )
        .run(runId, runId, AT, AT)
    seen.add(runId)
    db.sqlite
      .prepare(
        "INSERT INTO tool_calls (run_id, seq, tool, status, started_at) VALUES (?, ?, 'terminal', 'running', ?)",
      )
      .run(runId, step * 100 + 1, AT)
    const place = { sandbox: 'docker' as const, network: false, folder }
    return sandbox.run(
      shell(command, { requestId: `${runId}:${step}:1`, runId, place, timeoutMs: 1000, ...change }),
    )
  }
  return { db, clock, docker, sandbox, ask, errors }
}
const write = (name: string, text = name) => {
  fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true })
  fs.writeFileSync(path.join(folder, name), text)
}
function filesOf(db: ScoreDb, runId: string): string[] {
  const { made, cut } = commandFiles(db.sqlite, JSON.stringify([runId]))
  const named = made.map((one) => {
    if (!('path' in one) || !('command' in one)) throw new Error('Not the file of a command')
    expect(one.agentId).toBe('builder')
    return `${one.command} ${path.relative(folder, one.path)}`
  })
  return [...named, ...(cut ? ['and more'] : [])].sort()
}

test('U22-d: a command that ends well, badly, too late or by Stop has its files written down; one that never ran has none', async () => {
  const how = fc.constantFrom('ok', 'failed', 'late', 'stopped', 'never ran' as const)
  await fc.assert(
    fc.asyncProperty(fc.array(how, { minLength: 1, maxLength: 4 }), async (ends) => {
      for (const name of fs.readdirSync(folder)) fs.rmSync(path.join(folder, name))
      const { db, clock, docker, ask, errors } = world()
      const expected: string[] = []
      for (const [index, end] of ends.entries()) {
        const stop = new AbortController()
        docker.program = () => ({ ms: end === 'late' || end === 'stopped' ? Infinity : 5, code: end === 'failed' ? 2 : 0, output: [] }) // prettier-ignore
        docker.mode = (verb) => (end === 'never ran' && verb === 'create' ? 'error' : 'ok')
        docker.onStart = () => {
          write(`page-${index}.html`)
          if (end === 'stopped') void clock.after(3).then(() => stop.abort())
        }
        const { kind } = await clock.until(ask('run', index + 1, 'make', { signal: stop.signal }))
        const kinds = { ok: 'exited', failed: 'exited', late: 'timeout', stopped: 'stopped', 'never ran': 'unavailable' } // prettier-ignore
        expect(kind).toBe(kinds[end])
        if (end !== 'never ran') expected.push(`made page-${index}.html`)
      }
      expect(filesOf(db, 'run')).toEqual(expected.sort())
      expect(errors).toEqual([])
    }),
    { numRuns: 25 },
  )
}, 60_000)

test('U22-e: what a command writes after its time limit is written down once it is gone', async () => {
  const { db, clock, docker, ask, sandbox } = world()
  docker.program = () => ({ ms: Infinity, code: 0, output: [] })
  docker.mode = (verb) => (verb === 'rm' && clock.time < 20_000 ? 'error' : 'ok')
  docker.onStart = () => write('first.html')
  expect((await clock.until(ask('run', 1, 'serve'))).kind).toBe('timeout')
  expect(filesOf(db, 'run')).toEqual(['made first.html'])
  write('second.html')
  for (let n = 0; n < 40 && filesOf(db, 'run').length < 2; n += 1) {
    await clock.pass(5_000)
    await wait(5)
  }
  expect(filesOf(db, 'run')).toEqual(['made first.html', 'made second.html'])
  sandbox.close()
})

test('U22-e: what it took away again after its time limit is not told as made', async () => {
  const { db, clock, docker, ask, sandbox } = world()
  docker.program = () => ({ ms: Infinity, code: 0, output: [] })
  docker.mode = (verb) => (verb === 'rm' && clock.time < 20_000 ? 'error' : 'ok')
  docker.onStart = () => write('half.html')
  await clock.until(ask('run', 1, 'serve'))
  expect(filesOf(db, 'run')).toEqual(['made half.html'])
  fs.rmSync(path.join(folder, 'half.html'))
  for (let n = 0; n < 40 && filesOf(db, 'run').length > 0; n += 1) {
    await clock.pass(5_000)
    await wait(5)
  }
  expect(filesOf(db, 'run')).toEqual([])
  sandbox.close()
})

test('U22-f: a file goes to the command in whose time it changed; to both where that can’t be told; never to a third', async () => {
  const { db, clock, docker, ask } = world()
  docker.program = ({ args }) => ({ ms: Number(String(args.at(-1)).split(' ')[1]), code: 0, output: [] }) // prettier-ignore
  docker.onStart = (id) =>
    write(`${String(docker.containers.get(id)!.args.at(-1)).split(' ')[0]}.md`)
  await clock.until(ask('one', 1, 'alone 5'))
  // Side by side in one folder, as two agents do.
  await clock.until(Promise.all([ask('one', 2, 'left 50'), ask('two', 1, 'right 50')]))
  await clock.until(ask('three', 1, 'last 5'))
  const [one, two, three] = ['one', 'two', 'three'].map((runId) => filesOf(db, runId))
  expect(one).toEqual(expect.arrayContaining(['made alone.md', 'made left.md']))
  expect(two).toContain('made right.md')
  expect(two).not.toContain('made alone.md')
  expect(three).toEqual(['made last.md'])

  // Two helpers of one turn: their commands wait for each other, so each has its own file and no other.
  await clock.until(Promise.all([ask('team', 1, 'first 50'), ask('team', 2, 'second 50')]))
  const bySeq = db.sqlite
    .prepare("SELECT seq, path FROM command_files WHERE run_id = 'team' ORDER BY seq")
    .all()
  expect(bySeq).toEqual([
    { seq: 101, path: 'first.md' },
    { seq: 201, path: 'second.md' },
  ])
})

test('U22-b: very many files are cut to those a person would open, and it says so; a folder too large to see too', async () => {
  const { db, clock, docker, ask } = world()
  docker.onStart = () => {
    for (let n = 0; n < COMMAND_FILES + 20; n += 1) write(`out/${n}.js`, 'x')
    write('out/deep/index.html')
  }
  await clock.until(ask('run', 1, 'build'))
  const files = filesOf(db, 'run')
  expect(files).toHaveLength(COMMAND_FILES + 1)
  expect(files).toEqual(expect.arrayContaining(['made out/deep/index.html', 'and more']))

  const small = world({ ...LOOK_LIMITS, entries: 10 })
  small.docker.onStart = () => undefined
  await small.clock.until(small.ask('run', 1, 'ls'))
  expect(filesOf(small.db, 'run')).toEqual(['and more'])
})

test('a step that was deleted meanwhile and a command that changes nothing leave no row', async () => {
  const { db, clock, docker, ask, errors } = world()
  await clock.until(ask('run', 1, 'ls'))
  docker.onStart = () => {
    write('a.md')
    db.sqlite.exec("DELETE FROM tool_calls WHERE run_id = 'run'")
  }
  expect((await clock.until(ask('run', 2, 'make'))).kind).toBe('exited')
  expect(db.sqlite.prepare('SELECT count(*) AS n FROM command_looks').get()).toEqual({ n: 0 })
  expect(errors).toEqual([])
})

test('the rows go with their run’s steps', async () => {
  const { db, clock, docker, ask } = world()
  docker.onStart = () => write('a.md')
  await clock.until(ask('run', 1, 'make'))
  expect(filesOf(db, 'run')).toEqual(['made a.md'])
  db.sqlite.exec("DELETE FROM tool_calls WHERE run_id = 'run'")
  for (const table of ['command_looks', 'command_files'])
    expect(db.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 })
})
