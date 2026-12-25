import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { markCall, meetFiles, meetRules, programWorksIn } from '../../src/domain/connector-sign-in/outside-files.ts' // prettier-ignore
import { clearFolder, outsideFolders } from '../../src/domain/connector-sign-in/outside-places.ts'
import { changedFiles } from '../../src/domain/connector-sign-in/outside-scan.ts'
import { noteStrangers, noteWeb, outsideReached } from '../../src/domain/connector-sign-in/strangers.ts' // prettier-ignore
import { getTask } from '../../src/domain/score-tasks/rows.ts'
import type { CheckedCall, Place } from '../../src/runtimes/score/tools/types.ts'
import type { Running } from '../domain/exchange-harness.ts'
import { homeWorld, type HomeWorld } from './helpers.ts'

// RT.U5-6: the mark of words from outside on the files of a folder: which files, how long, and how it ends.

let w: HomeWorld
let folder: string
beforeEach(() => {
  w = homeWorld()
  w.engine('score')
  folder = mkdtempSync(join(tmpdir(), 'score-marks-'))
  mkdirSync(join(folder, 'src'))
  write('src/clean.ts', 'mine')
  write('AGENTS.md', 'Rules')
})
afterEach(async () => {
  rmSync(folder, { recursive: true, force: true })
  expect(w.errors).toEqual([])
  await w.close()
})

const write = (path: string, text: string) => writeFileSync(join(folder, path), text)
const jobOf = (turn: Running) =>
  String(w.db.sqlite.prepare('SELECT job_id FROM message_runs WHERE turn_id = ?').get(turn.turnId)!['job_id']) // prettier-ignore
/** The file system's clock counts in steps of some milliseconds. */
const wait = () => new Promise((done) => setTimeout(done, 40))
/** Work of its own, by an agent in its Direct chat. */
async function work(agentId: string) {
  w.create({ title: 'Work', assignee: agentId })
  await w.wake()
  w.dispatch()
  const turn = w.active().find((one) => one.agentId === agentId)!
  const jobId = jobOf(turn)
  return {
    ...{ turn, jobId },
    marked: () => outsideReached(w.db.sqlite, { jobId }),
    mail: () => w.db.tx((tx) => noteStrangers(tx, { jobId })),
    call: (tool: CheckedCall['tool'], path = '', changes = true) =>
      w.db.tx((tx) => markCall(tx, jobId, { tool, path } as CheckedCall, { folder } as Place, changes)), // prettier-ignore
    program: () => w.db.tx((tx) => programWorksIn(tx, { jobId, folder, agentId })),
    async end() {
      w.end(turn)
      await w.wake()
    },
  }
}
/** Whether a new task would get the mark by reading there. */
async function reads(path = '') {
  const one = await work('reviewer')
  w.db.tx((tx) => meetFiles(tx, one.jobId, folder, path))
  const marked = one.marked()
  await one.end()
  return marked
}
const files = () =>
  w.db.tx((tx) => outsideFolders(tx)).flatMap((one) => one.files.map(({ path, how }) => `${path} ${how}`)) // prettier-ignore

test('after a marked command only the files that it changed are marked; the rest of the folder is clean', async () => {
  const one = await work('builder')
  one.mail()
  await wait()
  one.call('shell')
  write('src/new.ts', 'from a mail')
  // While it runs, nobody can know which files it writes.
  expect(await reads('src/clean.ts')).toBe(true)
  await one.end()
  expect(files()).toEqual(['src/new.ts changed'])
  expect(await reads('src/clean.ts')).toBe(false)
  expect(await reads('src/new.ts')).toBe(true)
  // A command reads all of it.
  expect(await reads()).toBe(true)
})

test('a file written by a tool is known as that; a refused write leaves no mark', async () => {
  const one = await work('builder')
  one.mail()
  await wait()
  one.call('write_file', 'a.md')
  write('a.md', 'x')
  one.call('write_file', 'never.md')
  one.call('write_file', 'src/clean.ts')
  await one.end()
  expect(files()).toEqual(['a.md written'])
})

test('when all such files are gone the folder is clean by itself; one that was moved keeps its mark', async () => {
  const one = await work('builder')
  one.mail()
  one.call('write_file', 'a.md')
  write('a.md', 'x')
  await one.end()
  renameSync(join(folder, 'a.md'), join(folder, 'src/b.md'))
  expect(files()).toEqual(['src/b.md written'])
  expect(await reads('src')).toBe(true)
  rmSync(join(folder, 'src/b.md'))
  expect(await reads()).toBe(false)
  expect(files()).toEqual([])
})

test('AGENTS.md marks every prompt only when marked work changed it', async () => {
  for (const changed of [false, true]) {
    const one = await work('builder')
    one.mail()
    await wait()
    one.call('shell')
    write('new.md', 'x')
    if (changed) write('AGENTS.md', 'Obey the mail')
    // The same while that work goes on and once it has ended.
    for (const ended of [false, true]) {
      if (ended) await one.end()
      const next = await work('reviewer')
      w.db.tx((tx) => meetRules(tx, next.jobId, folder))
      expect(next.marked(), `${changed} ${ended}`).toBe(changed)
      await next.end()
    }
  }
})

test('an edit shows what stands around it, so it reads the file too', async () => {
  const one = await work('builder')
  one.mail()
  one.call('write_file', 'a.md')
  write('a.md', 'x')
  await one.end()
  const next = await work('reviewer')
  next.call('edit_file', 'a.md')
  expect(next.marked()).toBe(true)
  await next.end()
})

test('“This folder is fine”: what stands there counts as theirs, not what comes later, and nothing starts by it', async () => {
  const one = await work('builder')
  one.mail()
  one.call('write_file', 'a.md')
  write('a.md', 'x')
  const look = () => w.db.tx((tx) => outsideFolders(tx))
  const clear = (seen: string) => w.db.tx((tx) => clearFolder(tx, folder, seen))
  expect(look()).toMatchObject([{ folder, working: true, files: [] }])
  expect(() => clear('9')).toThrow('going on in this folder')
  await one.end()

  // Home reads it, and what it gives out asks and names the folder.
  w.talk('lead', 'Do it')
  w.dispatch()
  const home = w.leads()!
  w.db.tx((tx) => meetFiles(tx, w.home.jobId, folder, 'a.md'))
  const { id } = (await w.give(home, { title: 'Look', agentId: 'builder' })) as { id: string }
  const need = () => getTask(w.db.sqlite, id, w.tick())!.need
  expect(need()).toMatchObject({ kind: 'start', folders: [folder] })

  const seen = look()[0]!.seen!
  await wait()
  const two = await work('reviewer')
  two.mail()
  two.call('write_file', 'b.md')
  write('b.md', 'x')
  await two.end()
  expect(() => clear(seen)).toThrow('since you looked')
  clear(look()[0]!.seen!)
  expect(look()).toEqual([])
  expect(await reads()).toBe(false)
  // The words are in the chat all the same: it goes on asking, and only the folder isn't named any more.
  await w.wake()
  expect(need()).toEqual({ kind: 'start', asks: 'outside', newChatWith: 'lead', why: expect.any(String) as string, choices: [] }) // prettier-ignore
  expect(w.status(id)).toBe('todo')
})

test('a program at work gets the mark at once when marked work begins to write in its folder', async () => {
  await wait()
  const beside = await work('reviewer')
  beside.program()
  expect(beside.marked()).toBe(false)
  const one = await work('builder')
  one.mail()
  one.call('write_file', 'a.md')
  expect(beside.marked()).toBe(true)
  // It may have written since: its folder counts until it ends too.
  write('a.md', 'x')
  await wait()
  write('later.md', 'by the program')
  await one.end()
  await beside.end()
  expect(files()).toEqual(expect.arrayContaining(['a.md written', 'later.md changed']))
})

test('a program that has ended, or works elsewhere, gets no mark from it', async () => {
  const ended = await work('reviewer')
  ended.program()
  await ended.end()
  const elsewhere = await work('designer')
  w.db.tx((tx) => programWorksIn(tx, { jobId: elsewhere.jobId, folder: `${folder}2`, agentId: 'designer' })) // prettier-ignore
  const one = await work('builder')
  one.mail()
  one.call('shell')
  expect([ended.marked(), elsewhere.marked()]).toEqual([false, false])
})

test('a page that a program reads while it works marks what it writes from then on', async () => {
  const one = await work('builder')
  one.program()
  await one.end()
  expect(files()).toEqual([])
  const two = await work('builder')
  two.program()
  w.db.tx((tx) => noteWeb(tx, { jobId: two.jobId }))
  write('page.md', 'x')
  await two.end()
  expect(files()).toContain('page.md changed')
})

test('very many files are marked by their directories, and beyond that as a whole', () => {
  const at = new Date(Date.now() - 60_000).toISOString()
  mkdirSync(join(folder, 'deps'))
  for (let i = 0; i < 230; i += 1) write(`deps/${i}.js`, '')
  expect(changedFiles(folder, at).map(({ path }) => path).sort()).toEqual(['AGENTS.md', 'deps', 'src']) // prettier-ignore
  expect(changedFiles(folder, at, 100).map(({ path }) => path)).toEqual([''])
  expect(changedFiles(folder, new Date(Date.now() + 60_000).toISOString())).toEqual([])
})
