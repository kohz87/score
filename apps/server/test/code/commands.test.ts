import { expect, test } from 'vitest'
import { LOST } from '../../src/code/command.ts'
import { NEVER_RUN } from '../../src/code/line-check.ts'
import { KEPT_COMMANDS, KEPT_MS, tidyCode } from '../../src/code/tidy.ts'
import { createFakeSandbox } from '../../src/runtimes/score/sandbox/fake-sandbox.ts'
import { insertRow } from '../db-helpers.ts'
import type { Mode, Program } from '../score/docker-made-up.ts'
import { allow, askOf, lineOf, serve, START, world, type ServerOptions } from './command-helpers.ts'
import { AGENT, PROJECT, TWIN } from './helpers.ts'

// RT.U4-3: the terminal of Code. `commands.property.test.ts` has the random orders, `command-output.test.ts` what it prints.

const prints = (text: string, change: Partial<Program> = {}): Program => ({
  ...{ ms: 5, code: 0, output: [['out', Buffer.from(text)]], ...change },
})
const started = (options: ServerOptions = {}) => {
  const all = world()
  return { ...all, server: serve(all, options) }
}
const matching = (pattern: RegExp) => expect.stringMatching(pattern) as string
const refusal = (status: number, message: RegExp = /./) => ({ status, message: matching(message) })

test('ls, a test run and an asked `rm -rf build` on the scripted box', async () => {
  const all = world()
  const { soon, clock } = all
  const server = serve(all, { box: createFakeSandbox(clock) })
  const run = (line: string) => soon(server.commands.runLine(AGENT, line))
  const ended = async (id: string) => {
    await clock.pass(60_000)
    return soon(server.commands.rest(AGENT, id, 0))
  }
  const ls = await run('ls')
  expect(ls).toMatchObject({ state: 'running', askId: null, note: null, folder: AGENT })
  expect(await ended(ls.id)).toMatchObject({ state: 'ended', code: 0, piece: 'README.md\nbuild\n' })
  // The scripted box has no such program and says so, as a test run that fails.
  const tests = await run('pnpm test')
  expect(await ended(tests.id)).toMatchObject({ state: 'ended', code: 127 })

  const rm = await run('rm -rf build')
  expect(rm).toMatchObject({ state: 'asking', output: '', endedAt: null })
  expect(askOf(server, rm)).toMatchObject({
    ...{ kind: 'command', state: 'open', folder: AGENT },
    card: {
      command: 'rm -rf build',
      reasons: expect.arrayContaining([
        'This is on the list of risky commands: recursive delete.',
      ]) as string[],
    },
  })
  expect((await ended(rm.id)).state).toBe('asking')
  expect(await soon(allow(server, rm))).toMatchObject({ state: 'used' })
  expect(await ended(rm.id)).toMatchObject({ piece: 'Removed 1 file(s) of build.\n', code: 0 })
  expect(server.told).toHaveLength(3)
  expect(server.errors).toEqual([])
})

test('a line reaches the box as it was typed, in the folder, without network', async () => {
  const { soon, clock, docker, server, at } = started()
  const line = `echo "a  b" '$HOME' ü | wc -c`
  await soon(server.commands.runLine(PROJECT, line))
  await clock.pass(5000)
  const create = docker.calls.find(({ args }) => args[0] === 'create' && lineOf(args) === line)!
  expect(create.args.join(' ')).toContain(`src=${at.site},`)
  expect(create.args.join(' ')).toContain('--network none')
  expect(create.args).toContain('/bin/sh')
})

test('refused lines start nothing and are kept with their reason', async () => {
  const { soon, clock, docker, server } = started()
  for (const [line, note] of [
    ['rm -rf /', NEVER_RUN],
    ['git push', 'Use Push above: this terminal has no network.'],
  ] as const) {
    const refused = await soon(server.commands.runLine(AGENT, line))
    expect(refused).toMatchObject({ state: 'refused', note, code: null, askId: null })
    expect(refused.endedAt).toBe(refused.at)
  }
  await clock.pass(5000)
  expect(docker.started).toEqual([])
  expect(server.told).toEqual([])
})

// Everything that can be wrong with the box. Nothing may start another way, so the made-up Docker sees all there is.
type Modes = Partial<Record<string, Mode>>
const modes = (bad: Modes) => (verb: string) => bad[verb] ?? 'ok'
const broken: { what: string; deps?: ServerOptions['deps']; mode?: Modes; runs?: RegExp }[] = [
  { what: 'the image is missing', deps: { image: () => null } },
  { what: 'Docker isn’t installed', deps: { find: () => null } },
  { what: 'what an earlier start left isn’t known', deps: { leftoversListed: () => false } },
  { what: 'the folder is another one by now', deps: { checkRoot: async () => '/elsewhere' } },
  { what: 'no box can be made', mode: { create: 'error' } },
  { what: 'Docker doesn’t answer', mode: { create: 'hang' } },
  { what: 'the box doesn’t start', mode: { start: 'error' } },
  { what: 'Docker goes away while it runs', mode: { start: 'lost' }, runs: /may have done part/ },
  { what: 'Docker goes silent', mode: { start: 'silent' }, runs: /after 2 minutes/ },
]
test.each(broken)('$what: nothing runs anywhere else', async ({ deps, mode = {}, runs }) => {
  const { soon, clock, docker, server } = started(deps ? { deps } : {})
  docker.mode = modes(mode)
  docker.program = () => prints('said\n', { ms: 1000 })
  const { id } = await soon(server.commands.runLine(AGENT, 'ls'))
  await clock.pass(200_000)
  const end = await soon(server.commands.rest(AGENT, id, 0))
  expect(end).toMatchObject({ state: 'ended', code: null, note: matching(runs ?? /nothing ran/) })
  // Docker's own words are not the command's.
  if (!runs) expect(end).toMatchObject({ piece: '', cut: false })
  expect(docker.started).toHaveLength(runs ? 1 : 0)
  expect(docker.calls.every(({ file }) => file === '/usr/bin/docker')).toBe(true)
})

test('what Docker said while it seemed to run goes when nothing ran', async () => {
  const all = world()
  const { soon, clock } = all
  const box = createFakeSandbox(clock)
  const server = serve(all, {
    box: {
      ...box,
      async run({ onPiece }) {
        onPiece?.('Cannot connect to the Docker daemon\n')
        await clock.after(2000)
        onPiece?.('Is it running?\n')
        return { kind: 'unavailable' }
      },
    },
  })
  const { id } = await soon(server.commands.runLine(AGENT, 'ls'))
  await clock.pass(1000)
  expect((await soon(server.commands.rest(AGENT, id, 0))).piece).toContain('Docker daemon')
  await clock.pass(5000)
  const end = await soon(server.commands.rest(AGENT, id, 20))
  expect(end).toMatchObject({ state: 'ended', from: 0, piece: '', cut: false })
  expect(end.note).toMatch(/nothing ran/)
  expect(server.told).toEqual([])
})

test('without a box a line and an answer are refused with the reason, and the ask stays open', async () => {
  const { soon, docker, server, at } = started()
  const asking = await soon(server.commands.runLine(AGENT, 'rm -rf build'))
  Object.assign(at.docker, { ready: false, reason: 'Docker isn’t running.' })
  const refused = { status: 409, code: 'conflict', message: 'Docker isn’t running.' }
  for (const line of ['ls', 'rm -rf build', 'git push'])
    await expect(soon(server.commands.runLine(AGENT, line))).rejects.toMatchObject(refused)
  await expect(soon(allow(server, asking))).rejects.toMatchObject(refused)
  expect(askOf(server, asking).state).toBe('open')
  expect(docker.started).toEqual([])
  Object.assign(at.docker, { ready: true, reason: null })
  expect((await soon(allow(server, asking))).state).toBe('used')
})

test('one command at a time in a folder, by whichever name; another folder and Git don’t wait', async () => {
  const { soon, clock, docker, server, at } = started()
  docker.program = () => prints('', { ms: 10_000 })
  const asking = await soon(server.commands.runLine(TWIN, 'rm -rf build'))
  const first = await soon(server.commands.runLine(AGENT, 'sleep 10'))
  const busy = refusal(409, /still running/)
  await expect(soon(server.commands.runLine(TWIN, 'ls'))).rejects.toMatchObject(busy)
  await expect(soon(allow(server, asking))).rejects.toMatchObject(busy)
  expect(askOf(server, asking).state).toBe('open')
  const { key } = (await at.folders.openFiles(PROJECT)) as { key: string }
  insertRow(at.db.sqlite, 'code_commands', {
    ...{ id: 'git', folder: key, ref: PROJECT, kind: 'git', command: 'status' },
    ...{ state: 'running', created_at: 'now', started_at: 'now' },
  })
  const other = await soon(server.commands.runLine(PROJECT, 'ls'))
  expect([first.state, other.state]).toEqual(['running', 'running'])
  await clock.pass(20_000)
  expect((await soon(allow(server, asking))).state).toBe('used')
  await clock.pass(20_000)
  const states = (await soon(server.commands.list(AGENT))).map(({ state }) => state)
  expect(states).toEqual(['ended', 'ended'])
})

test('a box that can’t be removed after the time limit keeps the next command waiting', async () => {
  const { soon, clock, docker, server } = started()
  docker.program = () => prints('', { ms: Infinity })
  docker.mode = modes({ rm: 'error' })
  const slow = await soon(server.commands.runLine(AGENT, 'sleep 999'))
  await clock.pass(125_000)
  expect((await soon(server.commands.rest(AGENT, slow.id, 0))).note).toMatch(/2 minutes/)
  const next = () => soon(server.commands.runLine(AGENT, 'ls'))
  await expect(next()).rejects.toMatchObject(refusal(409, /still ending/))
  docker.mode = () => 'ok'
  await clock.pass(120_000)
  expect((await next()).state).toBe('running')
})

test('Stop ends the box; a second one changes nothing; one that asks isn’t stopped', async () => {
  const { soon, clock, docker, server } = started()
  docker.program = () => prints('begun\n', { ms: Infinity })
  const { id } = await soon(server.commands.runLine(AGENT, 'sleep 999'))
  await clock.pass(1000)
  const stop = (ref: string, which: string) => soon(server.commands.stop(ref, which))
  const stopped = await stop(AGENT, id)
  const end = { state: 'ended', code: null, note: 'You stopped it.', output: 'begun\n' }
  expect(stopped).toMatchObject(end)
  expect(docker.containers.size).toBe(0)
  expect(await stop(AGENT, id)).toEqual(stopped)
  const asking = await soon(server.commands.runLine(AGENT, 'rm -rf build'))
  await expect(stop(AGENT, asking.id)).rejects.toMatchObject(refusal(409))
  await expect(stop(PROJECT, id)).rejects.toMatchObject(refusal(404))
})

test('after a restart what ran is lost and what asked is closed; the next command runs', async () => {
  const all = world()
  const { soon, clock, docker, events } = all
  docker.program = () => prints('half\n', { ms: Infinity })
  const first = serve(all)
  const asking = await soon(first.commands.runLine(AGENT, 'rm -rf build'))
  const ran = await soon(first.commands.runLine(AGENT, 'pnpm test'))
  await clock.pass(2000)
  const { digest } = askOf(first, asking)
  first.die()
  const before = events.length
  const second = serve(all)
  await clock.pass(2000)
  // Each name of the folder is told of both, and of the ask, once.
  const told = events.slice(before).map(({ id, folder }) => `${id} ${folder}`)
  const changed = [ran.id, asking.id, asking.askId!]
  expect(told.sort()).toEqual(changed.flatMap((id) => [`${id} ${AGENT}`, `${id} ${TWIN}`]).sort())
  const rows = await soon(second.commands.list(TWIN))
  const lost = { state: 'lost', code: null, note: LOST }
  expect(rows.find(({ id }) => id === ran.id)).toMatchObject({ ...lost, output: 'half\n' })
  const refused = { state: 'refused', note: matching(/restarted/) }
  expect(rows.find(({ id }) => id === asking.id)).toMatchObject(refused)
  const late = second.asks.answer(asking.askId!, 'allow', digest)
  await expect(soon(late)).rejects.toMatchObject(refusal(409))
  const last = await soon(second.commands.runLine(AGENT, 'ls'))
  expect(last.state).toBe('running')
  await soon(second.commands.close())
  const closed = await soon(second.commands.list(AGENT))
  expect(closed.find(({ id }) => id === last.id)).toMatchObject(lost)
  const more = second.commands.runLine(AGENT, 'ls')
  await expect(soon(more)).rejects.toMatchObject(refusal(409))
})

test('an end that can’t be stored at first is stored later', async () => {
  const { soon, at, clock, server } = started()
  const { id } = await soon(server.commands.runLine(AGENT, 'ls'))
  at.db.sqlite.exec(
    "CREATE TRIGGER full BEFORE UPDATE ON code_commands BEGIN SELECT RAISE(ABORT, 'disk full'); END",
  )
  await clock.pass(5000)
  expect((await soon(server.commands.rest(AGENT, id, 0))).state).toBe('running')
  at.db.sqlite.exec('DROP TRIGGER full')
  await clock.pass(5000)
  expect((await soon(server.commands.rest(AGENT, id, 0))).state).toBe('ended')
  expect(server.errors.length).toBeGreaterThan(0)
})

test('tidy: 30 days, 500 of a folder; what waits, runs or has a box stays; asks go with their command', async () => {
  const { soon, at, server } = started()
  const { sqlite } = at.db
  const asked = await soon(server.commands.runLine(AGENT, 'rm -rf build'))
  await soon(server.asks.answer(asked.askId!, 'refuse', askOf(server, asked).digest))
  await soon(server.commands.runLine(AGENT, 'rm -rf dist'))
  const row = (id: string, time: number, kind = 'terminal') =>
    insertRow(sqlite, 'code_commands', {
      ...{ id, folder: 'ab'.repeat(32), ref: PROJECT, kind, command: 'ls', state: 'running' },
      ...{ created_at: new Date(time).toISOString(), started_at: 'x' },
    })
  for (let n = 0; n < KEPT_COMMANDS + 7; n += 1) row(`c${n}`, START + n)
  for (let n = 0; n < 3; n += 1) row(`g${n}`, START - 10, 'git')
  for (const id of ['c0', 'c1'])
    insertRow(sqlite, 'score_sandboxes', {
      ...{ id, kind: 'docker', container_id: id, created_at: 'x', code_command_id: id },
      gone_at: id === 'c0' ? null : 'x',
    })
  sqlite.exec("UPDATE code_commands SET state = 'ended', ended_at = 'x' WHERE state = 'running'")
  row('runs', START - 5)
  const ids = () =>
    sqlite
      .prepare('SELECT id FROM code_commands')
      .all()
      .map(({ id }) => id)
  // c0 has a box that may still be there; `runs` still runs.
  expect(tidyCode(at.db, { now: START + 1000 })).toEqual({ commands: 6, asks: 0 })
  expect(ids()).toEqual(expect.arrayContaining(['c0', 'c7', 'g0', 'runs']))
  expect(ids()).not.toContain('c1')
  expect(tidyCode(at.db, { now: START + 1000 })).toEqual({ commands: 0, asks: 0 })
  expect(tidyCode(at.db, { now: START + KEPT_MS + 60_000 }).asks).toBe(1)
  // What still asks and what still runs stays, however old.
  const left = sqlite
    .prepare("SELECT state FROM code_commands WHERE id != 'c0' ORDER BY state")
    .all()
  expect(left.map(({ state }) => state)).toEqual(['asking', 'running'])
  expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})
