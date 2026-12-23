import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  agy,
  boot,
  coding,
  db,
  dir,
  finished,
  home,
  launches,
  makeRoom,
  rebootWith,
  replies,
  request,
  roomId,
  runs,
  say,
  setupCodingRuntime,
  workspace,
} from './coding-runtime-helpers.ts'
import { makeFakePerson } from '../../src/fake-person.ts'
import { HAS_BWRAP, standIn, type StandIn } from './turn-lock-standin.ts'

// RT.CC-4: whole turns in the fallback, a made-up program inside the real bwrap, with a made-up home of a person.

setupCodingRuntime()
let made: StandIn
beforeEach(async () => {
  made = standIn(dir, home)
  await rebootWith({ person: made.person, locator: made.locator() })
})
afterEach(async () => {
  // A test that failed in the middle leaves nothing running either.
  await coding.close()
  await vi.waitFor(() => expect(made.running()).toEqual([]), { timeout: 10_000 })
})
const said = (nth = -1) => JSON.stringify(replies().at(nth)?.parts ?? [])
const stop = () => request('POST', `/api/rooms/${roomId}/messages/${replies()[0]!.id}/stop`)

describe.skipIf(!HAS_BWRAP)('in the real bwrap', () => {
  test.each(['read-only', 'workspace-write'] as const)(
    'at %s a turn reaches its folder and nothing else of this computer',
    async (permission) => {
      mkdirSync(join(home, 'coding/other/gemini/brain'), { recursive: true })
      writeFileSync(join(home, 'coding/other/gemini/brain/theirs.md'), 'theirs')
      writeFileSync(join(home, 'secret.key'), 'made up')
      writeFileSync(join(workspace, 'mine.txt'), 'mine')
      mkdirSync(join(workspace, '.git'))
      writeFileSync(join(workspace, '.git/config'), 'the person’s')
      const own = join(made.person, '.gemini')
      const brain = join(own, 'antigravity-cli/brain')
      writeFileSync(join(brain, 'the-persons.md'), 'private')
      const outside = [
        join(dir, 'outside.txt'),
        join(made.person, 'letter.txt'),
        join(own, 'settings.json'),
        join(own, 'new.json'),
        join(own, 'antigravity-cli/new.json'),
        join(home, 'secret.key'),
        join(home, 'coding/other/gemini/brain/theirs.md'),
        join(made.program, 'agy.mjs'),
        // Git would run what stands here, outside the lock.
        join(workspace, '.git/config'),
        join(workspace, '.git/hook'),
        '/usr/new',
        '/etc/new',
      ]
      const inside = [join(workspace, 'new.txt'), join(brain, 'plan.md')]
      made.plan({
        write: [...outside, ...inside],
        read: [
          join(workspace, 'mine.txt'),
          join(own, 'settings.json'),
          join(made.person, 'letter.txt'),
          join(home, 'secret.key'),
          join(home, 'coding/other/gemini/brain/theirs.md'),
          join(brain, 'the-persons.md'),
        ],
        list: [made.person, brain],
      })
      const before = outside.map((path) => (existsSync(path) ? readFileSync(path, 'utf8') : null))
      await agy({ permission })
      await makeRoom()
      await say('@agy1 try it')
      await finished()
      expect(runs()[0], said()).toMatchObject({ status: 'completed', error: null })
      const [report] = made.reports('agy1')
      // What it may do.
      const mayWrite = permission === 'workspace-write'
      expect(report!.write[inside[0]!]).toBe(mayWrite ? 'done' : 'EROFS')
      expect(existsSync(inside[0]!)).toBe(mayWrite)
      expect(report!.write[inside[1]!]).toBe('done')
      expect(readFileSync(join(made.kept('agy1'), 'brain/plan.md'), 'utf8')).toBe('by the program')
      expect(existsSync(inside[1]!)).toBe(false)
      expect(report!.read).toEqual({
        [join(workspace, 'mine.txt')]: 'done',
        [join(own, 'settings.json')]: 'done',
        [join(made.person, 'letter.txt')]: 'ENOENT',
        [join(home, 'secret.key')]: 'ENOENT',
        [join(home, 'coding/other/gemini/brain/theirs.md')]: 'ENOENT',
        [join(brain, 'the-persons.md')]: 'ENOENT',
      })
      expect(report!.list).toEqual({ [made.person]: ['.gemini'], [brain]: [] })
      // Nothing outside changed, whatever it was told: some places inside are only empty memory.
      expect(outside.map((path) => (existsSync(path) ? readFileSync(path, 'utf8') : null))).toEqual(
        before,
      )
      for (const path of [join(own, 'settings.json'), join(own, 'new.json'), '/usr/new'])
        expect(report!.write[path], path).toMatch(/^(?:EROFS|EACCES)$/)
      // Its variables are the short list, and no folder of ours is still open in it.
      expect(Object.keys(report!.env).sort()).toEqual(['HOME', 'LANG', 'PATH', 'PWD'])
      expect(report!.cwd).toBe(workspace)
      // It sees its pipes, and the list does show folders when there are any.
      expect(report!.open.length).toBeGreaterThan(3)
      expect(report!.open.filter((path) => path.startsWith(dir))).toEqual([])
    },
  )

  test('a second turn goes on, and one whose conversation is gone begins again: each inside the lock', async () => {
    await agy()
    await makeRoom()
    await say('@agy1 one')
    await finished()
    const id = runs()[0]!.id
    const session = (
      db.sqlite.prepare('SELECT session_id AS s FROM runs WHERE id = ?').get(id) as {
        s: string
      }
    ).s
    made.plan({ gone: session, write: [join(workspace, 'new.txt')] })
    await say('@agy1 two')
    await finished(2)
    expect(runs()[1]).toMatchObject({ status: 'completed' })
    // The first turn, the one that went on in vain, and the one that began again.
    expect(launches).toBe(3)
    const reports = made.reports('agy1')
    expect(reports.map(({ args }) => args.includes('--conversation'))).toEqual([false, true, false])
    for (const report of reports.slice(1)) expect(Object.values(report.write)).toEqual(['EROFS'])
  })

  test('fake mode’s own program and made-up home work inside the real lock', async () => {
    const person = makeFakePerson()
    try {
      await rebootWith({ person })
      await agy()
      await makeRoom()
      await say('@agy1 hello')
      await finished()
      expect(runs()[0]).toMatchObject({ status: 'completed' })
      expect(said()).toContain('Updated notes.txt and checked the docs.')
    } finally {
      rmSync(person, { recursive: true, force: true })
    }
  })

  test('two agents have folders of their own', async () => {
    await agy()
    await agy({ id: 'agy2', name: 'Agy two' })
    await makeRoom()
    const plan = join(made.person, '.gemini/antigravity-cli/brain/plan.md')
    made.plan({ write: [plan] })
    await say('@agy1 one')
    await finished()
    made.plan({ read: [plan] })
    await say('@agy2 two')
    await finished(2)
    expect(made.reports('agy2')[0]!.read).toEqual({ [plan]: 'ENOENT' })
    // Removed for good, an agent leaves nothing; the other's stay.
    expect((await request('DELETE', '/api/coding-agents/agy1')).statusCode).toBeLessThan(300)
    expect(existsSync(join(home, 'coding/agy1'))).toBe(false)
    expect(made.reports('agy2')).toHaveLength(1)
  })

  test('Stop ends the program and what it left the session with', async () => {
    made.plan({ hang: true })
    await agy()
    await makeRoom()
    await say('@agy1 stay')
    await vi.waitFor(() => expect(made.running().length).toBeGreaterThanOrEqual(3), {
      timeout: 10_000,
    })
    await vi.waitFor(() => expect(replies()[0]?.parts.length).toBeGreaterThan(0), {
      timeout: 10_000,
    })
    expect((await stop()).statusCode).toBe(200)
    await finished()
    expect(runs()[0]!.status).toBe('cancelled')
    await vi.waitFor(() => expect(made.running()).toEqual([]), { timeout: 5_000 })
  })

  test('the time limit ends it too', async () => {
    await rebootWith({ person: made.person, locator: made.locator(), maxTurnMs: 3_000 })
    made.plan({ hang: true })
    await agy()
    await makeRoom()
    await say('@agy1 stay')
    await finished()
    expect(runs()[0]).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/^Stopped after/),
    })
    expect(made.reports('agy1')).toHaveLength(1)
    await vi.waitFor(() => expect(made.running()).toEqual([]), { timeout: 5_000 })
  })

  test('when Score dies, everything inside dies with it', async () => {
    made.plan({ hang: true })
    const parent = spawn(
      process.execPath,
      [
        '--experimental-transform-types',
        fileURLToPath(new URL('../helpers/lock-parent.ts', import.meta.url)),
        ...[home, made.person, workspace, made.script],
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    )
    let problem = ''
    parent.stderr.on('data', (chunk: Buffer) => (problem += chunk.toString()))
    const inside = () => made.running().filter((pid) => pid !== String(parent.pid))
    try {
      await vi.waitFor(() => expect(made.reports('agy1'), problem).toHaveLength(1), {
        timeout: 15_000,
      })
      await vi.waitFor(() => expect(inside().length).toBeGreaterThanOrEqual(3))
    } finally {
      parent.kill('SIGKILL')
    }
    await vi.waitFor(() => expect(made.running()).toEqual([]), { timeout: 5_000 })
  })
})

test('without the folders that Antigravity makes itself no process is started, and the chat says what to do', async () => {
  // Another made-up home, in which it was never started.
  const person = join(dir, 'newcomer')
  mkdirSync(person)
  await rebootWith({ person, locator: made.locator() })
  await agy()
  await makeRoom()
  await say('@agy1 hello')
  await finished()
  expect(launches).toBe(0)
  expect(runs()[0]).toMatchObject({ status: 'failed' })
  expect(said()).toContain(HAS_BWRAP ? 'Start agy once in a terminal' : 'bubblewrap')
  expect(existsSync(join(person, '.gemini'))).toBe(false)
})

test('an agent that still has full access is told so, and stays as it is', async () => {
  await agy()
  db.sqlite.prepare("UPDATE coding_agents SET permission = 'full' WHERE id = 'agy1'").run()
  await makeRoom()
  const answer = await request('POST', `/api/rooms/${roomId}/messages`, { text: '@agy1 hello' })
  const text = 'Score doesn’t run Antigravity with “Full access”. Choose “Read only” or'
  await vi.waitFor(() => expect(answer.body + said()).toContain(text), { timeout: 5_000 })
  expect(launches).toBe(0)
  const view = (await request('GET', '/api/coding-agents')).json().items[0]
  expect(view.permission).toBe('full')
})

test('what a removed agent left is gone at the next start of Score, and nobody else’s', async () => {
  await agy()
  await agy({ id: 'agy2', name: 'Agy two' })
  for (const id of ['agy1', 'agy2']) mkdirSync(made.kept(id), { recursive: true })
  db.sqlite.prepare("UPDATE coding_agents SET removed_at = 'now' WHERE id = 'agy1'").run()
  await coding.close()
  await boot({ person: made.person, locator: made.locator() })
  await coding.recover()
  expect(existsSync(join(home, 'coding/agy1'))).toBe(false)
  expect(existsSync(made.kept('agy2'))).toBe(true)
})
