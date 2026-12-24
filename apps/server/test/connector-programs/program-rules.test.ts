import { mkdirSync, realpathSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import type { BoxPlan } from '../../src/connector-programs/box-start.ts'
import { programPlace } from '../../src/connector-programs/place.ts'
import { programRow } from '../../src/connector-programs/store.ts'
import { removeMcpServer } from '../../src/domain/mcp-servers/store.ts'
import type { DiskGuard } from '../../src/runtimes/score/sandbox/disk-guard.ts'
import { dir } from '../db-helpers.ts'
import { GOOD, madeUpPrograms, never, runtimeCode } from './made-up-programs.ts'

// What the second look at connectors that are programs found (RT.R3-11), each by example.

type World = ReturnType<typeof madeUpPrograms>
type Server = ReturnType<World['server']>
async function running(w: World, at: Server, id = 'one', over: Parameters<World['add']>[2] = {}) {
  await at.programs.cleanUp()
  await w.add(at, id, over)
  w.approve(at, id)
  await w.clock.until(at.programs.list(id))
}
const say = (at: Server, id = 'one') =>
  at.programs.call(id, { name: 'say', args: {} }, () => true, never)
const words = (args: string[], value?: string) => ({
  ...{ command: 'made-up', args, network: 'none' as const, folders: [] },
  env: [{ name: 'TOKEN', ...(value === undefined ? {} : { value }) }],
})
/** Says that the folder is full after `ms`, as the real one does. */
const fullAfter = (w: World, ms: number, seen: string[] = []): DiskGuard => ({
  async around(folder, signal, run) {
    seen.push(folder)
    const full = new AbortController()
    void w.clock.after(ms).then(() => full.abort())
    return run(AbortSignal.any([signal, full.signal]))
  },
})

test('a value that is changed or removed while the program answers is in no answer and not on the page', async () => {
  // Too short for the list of all secrets, which would find a longer one anyway.
  const old = 'short-old-1'
  for (const what of ['change', 'remove'] as const) {
    const w = madeUpPrograms({
      plans: [{ ...GOOD, callMs: 100, polite: false, says: `it is ${old}` }],
    })
    const at = w.server()
    await running(w, at, 'one', { env: [{ name: 'TOKEN', value: old }] })
    const answer = say(at)
    await w.clock.pass(50)
    const done =
      what === 'change'
        ? at.programs.change('one', words(['one', 'v2'], 'another value'))
        : (w.db.tx((sqlite) => removeMcpServer(sqlite, 'one', new Date().toISOString())),
          at.programs.removed('one'))
    await w.clock.pass(1)
    // It still runs, with the old value.
    expect(w.living()).toHaveLength(1)
    const page = at.programs.view(w.db.sqlite, 'one')
    if (what === 'change') expect(page?.said).toBe('ready with [redacted]')
    expect(JSON.stringify(page)).not.toContain(old)
    const said = await w.clock.until(answer)
    expect(said).toMatchObject({ kind: 'result', result: { content: [{ text: `it is ${old}` }] } }) // prettier-ignore
    expect(said.hidden).toContain(old)
    if (what === 'change') expect(said.hidden).toContain('another value')
    await w.clock.until(done)
    // What the old one wrote is nobody’s any more.
    if (what === 'change') expect(at.programs.view(w.db.sqlite, 'one')?.said).toBe('')
    await w.clock.until(at.programs.close())
  }
})

test('its own folder starts empty after another command, other arguments or other code, unless the person keeps it', async () => {
  const w = madeUpPrograms()
  const at = w.server()
  await running(w, at)
  const { emptied } = w
  expect(emptied).toEqual(['one'])
  const stored = () => at.programs.view(w.db.sqlite, 'one')!.stored
  const next = async (what: Promise<void>, asks: boolean, keep: boolean, empties: boolean) => {
    emptied.length = 0
    await w.clock.until(what)
    expect(stored()).toBe(asks)
    w.approve(at, 'one', keep)
    expect(stored()).toBe(false)
    await w.clock.until(at.programs.list('one'))
    expect(emptied).toEqual(empties ? ['one'] : [])
  }
  const change = (args: string[], value?: string) => at.programs.change('one', words(args, value))
  await next(change(['one', 'v2']), true, false, true)
  await next(change(['one', 'v3']), true, true, false)
  await next(change(['one', 'v3'], 'another value'), false, false, false)
  w.disk.code = runtimeCode('b'.repeat(64))
  await next(change(['one', 'v3']), true, false, true)
  // Once it is its own, it stays from one start to the next.
  emptied.length = 0
  await w.clock.pass(11 * 60_000)
  expect(w.living()).toEqual([])
  await w.clock.until(at.programs.list('one'))
  expect(emptied).toEqual([])
  expect(w.wrong).toEqual([])
  await w.clock.until(at.programs.close())
})

test('a program that fills the disk before it lists its tools is stopped, and stays off', async () => {
  const w = madeUpPrograms({ plans: [{ ...GOOD, greetMs: Infinity }] })
  const seen: string[] = []
  const at = w.server({ guard: fullAfter(w, 3000, seen) })
  await at.programs.cleanUp()
  await w.add(at, 'one')
  w.approve(at, 'one')
  const before = w.clock.time
  await expect(w.clock.until(at.programs.learn('one'))).rejects.toThrow('filled its own folder')
  // At once, and not when its time to greet is over.
  expect(w.clock.time - before).toBeLessThan(5000)
  expect(seen).toEqual([programPlace(w.base, 'one').own])
  expect(w.living()).toEqual([])
  await expect(w.clock.until(at.programs.learn('one'))).rejects.toThrow('filled its own folder')
  expect(w.boxes).toHaveLength(1)
  await w.clock.until(at.programs.close())
})

const fetchPlan = (w: World): BoxPlan => {
  const place = programPlace(w.base, 'one')
  mkdirSync(place.way, { recursive: true, mode: 0o700 })
  const own = join(place.top, 'fetch-0123456789abcdef')
  mkdirSync(own, { recursive: true, mode: 0o700 })
  return {
    ...{ id: 'one', place, own, starts: { with: 'node', file: null }, args: ['one', 'v1'] },
    ...{ code: null, internet: false, folders: [], values: {} },
  }
}

test('fetching is under the disk guard, in the folder it writes in', async () => {
  const w = madeUpPrograms({ plans: [{ ...GOOD, polite: false }] })
  const seen: string[] = []
  const at = w.server({ guard: fullAfter(w, 3000, seen) })
  await at.programs.cleanUp()
  const plan = fetchPlan(w)
  const work = at.keeper.alone({ ...plan }, 300_000, never)
  await expect(w.clock.until(work)).rejects.toThrow('more than 1 GB')
  expect(seen).toEqual([plan.own])
  expect(w.living()).toEqual([])
  expect(w.clock.time - Date.parse('2026-12-24T10:00:00.000Z')).toBeLessThan(60_000)
  await w.clock.until(at.programs.close())
})

test('seven at the same moment: six work, and one is told to wait', async () => {
  const w = madeUpPrograms()
  const at = w.server()
  await at.programs.cleanUp()
  const ids = Array.from({ length: 7 }, (_, n) => `c${n}`)
  for (const id of ids) {
    await w.add(at, id)
    w.approve(at, id)
  }
  const all = await w.clock.until(Promise.allSettled(ids.map((id) => at.programs.learn(id))))
  expect(all.map(({ status }) => status).sort()).toEqual([
    ...Array<string>(6).fill('fulfilled'),
    'rejected',
  ])
  expect(w.wrong).toEqual([])
  await w.clock.until(at.programs.close())
})

test('removing a connector ends what is being fetched for it', async () => {
  const w = madeUpPrograms()
  let ended = false
  const at = w.server(
    {},
    {
      fetch: (_, _meaning, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            ended = true
            reject(new Error('ended'))
          })
        }),
    },
  )
  await at.programs.cleanUp()
  await w.add(at, 'one', { command: 'npx', args: ['notes@1.2.3'] })
  const fetching = at.programs.fetch('one', programRow(w.db.sqlite, 'one')!.digest)
  const heard = expect(fetching).rejects.toThrow('Couldn’t find')
  await w.clock.pass(1000)
  w.db.tx((sqlite) => removeMcpServer(sqlite, 'one', new Date().toISOString()))
  await w.clock.until(at.programs.removed('one'))
  expect(ended).toBe(true)
  await heard
  expect(w.db.sqlite.prepare('SELECT 1 FROM connector_programs').all()).toEqual([])
  await w.clock.until(at.programs.close())
})

test('a link to a folder whose name can’t be shown is refused before anything is stored', async () => {
  // Somebody else can give the folder behind a link such a name.
  const strange = join(dir, 'a\u200db')
  mkdirSync(strange)
  symlinkSync(strange, join(dir, 'plain'))
  const w = madeUpPrograms()
  const at = w.server({}, {}, (path) => Promise.resolve(realpathSync(path)))
  await at.programs.cleanUp()
  for (const over of [
    { folders: [{ path: join(dir, 'plain'), write: false }] },
    { source: join(dir, 'plain') },
  ])
    await expect(w.add(at, 'one', over)).rejects.toThrow('can’t be shown')
  expect(w.db.sqlite.prepare('SELECT 1 FROM connector_programs').all()).toEqual([])
})

test.each([
  ['folders', `'[{"path":"/srv/a\u200db","write":false}]'`],
  ['args', `'["a\u202eb"]'`],
  ['env', `'{"a":1}'`],
  ['code', `'{}'`],
])('a row with unreadable %s says so; Score starts and the others work', async (column, value) => {
  const w = madeUpPrograms()
  const first = w.server()
  await running(w, first)
  await running(w, first, 'two')
  await w.clock.until(first.programs.close())
  w.db.sqlite.exec(`UPDATE connector_programs SET approved_digest = NULL, approved_at = NULL, ${column} = ${value} WHERE server_id = 'one'`) // prettier-ignore
  const at = w.server()
  await w.clock.until(at.programs.cleanUp())
  expect(at.programs.view(w.db.sqlite, 'one')).toMatchObject({
    ...{ state: 'broken', running: false },
    problem: expect.stringContaining('Remove it') as string,
  })
  const works: (() => Promise<unknown>)[] = [
    () => at.programs.list('one'),
    () => say(at),
    () => at.programs.fetch('one', 'x'),
  ]
  for (const work of works) await expect(w.clock.until(work())).rejects.toThrow('can’t read')
  expect(() => at.programs.approve('one', 'x')).toThrow('can’t read')
  await w.clock.until(at.programs.list('two'))
  expect(at.programs.view(w.db.sqlite, 'two')).toMatchObject({ state: 'ready', running: true })
  // It can go.
  w.db.tx((sqlite) => removeMcpServer(sqlite, 'one', new Date().toISOString()))
  await w.clock.until(at.programs.removed('one'))
  expect(at.programs.view(w.db.sqlite, 'one')).toBeNull()
  expect(w.errors).toEqual([])
  await w.clock.until(at.programs.close())
})

test('at its start Score deletes what a killed one left beside the code in use', async () => {
  const w = madeUpPrograms()
  const tidied: unknown[] = []
  const tidy = (at: { id: string }, code: unknown) =>
    Promise.resolve(void tidied.push([at.id, code]))
  const first = w.server()
  await running(w, first)
  await w.clock.until(first.programs.close())
  const at = w.server({}, { tidy })
  await w.clock.until(at.programs.cleanUp())
  await w.clock.pass(1)
  expect(tidied).toEqual([['one', programRow(w.db.sqlite, 'one')!.code]])
  await w.clock.until(at.programs.close())
})
