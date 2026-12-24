import fs from 'node:fs'
import path from 'node:path'
import { expect, test, vi } from 'vitest'
import { KEEP_COPY_MS } from '../../src/code/kept-copies.ts'
import { createRunTexts } from '../../src/code/run-texts.ts'
import { tidyRunTexts } from '../../src/code/run-texts-tidy.ts'
import { storeProfile } from '../engines/engines-helpers.ts'
import { filesIn, madeUpKey, programSandbox } from '../score/files-helpers.ts'
import { changesPlace } from './changes-helpers.ts'
import { copiesIn, mortal, quickSandbox, toolsOf } from './run-texts-helpers.ts'

// RT.U4-12, case by case: what the card says, how much is kept and how long, and what goes with an agent, a chat and a folder.

const DAY = 24 * 60 * 60_000
const place = () => {
  const p = changesPlace()
  const file = (name: string) => path.join(p.at.own, name)
  const tidy = () =>
    tidyRunTexts({
      ...{ db: p.at.db, texts: p.texts, folders: p.at.folders, clock: () => p.at.clock.now },
    })
  const rows = () => p.at.db.sqlite.prepare('SELECT * FROM run_texts ORDER BY path').all()
  /** A turn whose tools do this. */
  const run = async (work: (tools: ReturnType<typeof toolsOf>) => Promise<unknown>) => {
    const turn = await p.turn()
    await work(toolsOf(p, turn.runId))
    await p.h.finish(turn, 'Done.')
    return turn.messageId
  }
  const overwrite = (name: string, text: string) =>
    run(async (tools) => {
      await tools.read(name)
      expect(await tools.write(name, text)).toMatchObject({ state: 'ok' })
    })
  return { ...p, file, tidy, rows, run, overwrite }
}

test('the whole way with the real program: a file, a program and a new one come back with their rights, and go again', async () => {
  const p = place()
  p.write('a.md', 'one\n')
  p.write('go.sh', '#!/bin/sh\necho one\n')
  fs.chmodSync(p.file('go.sh'), 0o750)
  const turn = await p.turn()
  const tools = filesIn(p.at.own, programSandbox(p.at.own), turn.runId, p.texts)
  await tools.read('a.md')
  expect(await tools.write('a.md', 'two\n')).toMatchObject({ state: 'ok' })
  expect(await tools.edit('go.sh', 'one', 'two')).toMatchObject({ state: 'ok' })
  expect(await tools.write('new/deep.sh', 'three\n')).toMatchObject({ state: 'ok' })
  // A command made it a program. That stays its own doing, and comes back with the file.
  fs.chmodSync(p.file('new/deep.sh'), 0o711)
  await p.h.finish(turn, 'Done.')
  expect(await p.of(turn.messageId)).toMatchObject({ state: 'stands', count: 3, reason: null })
  expect(p.rows().map((row) => row['mode'])).toEqual([fs.statSync(p.file('a.md')).mode & 0o777, 0o750, null]) // prettier-ignore

  expect((await p.go(turn.messageId, 'undone')).json()).toMatchObject({ state: 'undone' })
  expect([p.read('a.md'), p.read('go.sh'), p.read('new/deep.sh')]).toEqual(['one\n', '#!/bin/sh\necho one\n', null]) // prettier-ignore
  expect(fs.statSync(p.file('go.sh')).mode & 0o777).toBe(0o750)
  expect((await p.go(turn.messageId, 'stands')).json()).toMatchObject({ state: 'stands' })
  expect([p.read('a.md'), p.read('new/deep.sh')]).toEqual(['two\n', 'three\n'])
  expect(fs.statSync(p.file('new/deep.sh')).mode & 0o777).toBe(0o711)
  // Nobody had to be asked for the rights.
  expect(p.programs.asked).toEqual([])
  expect((await p.go(turn.messageId, 'undone')).statusCode).toBe(200)
  expect(p.read('a.md')).toBe('one\n')
})

test('U4-12d: a file that ends as it began keeps the others from nothing: they go, and come back', async () => {
  const p = place()
  for (const kept of [true, false]) {
    p.write('a.md', 'one\n')
    p.write('b.md', 'one\n')
    const turn = await p.turn()
    const tools = toolsOf(p, turn.runId)
    for (const [name, text] of [
      ['a.md', 'two\n'],
      ['a.md', 'one\n'],
      ['b.md', 'two\n'],
    ] as const)
      // prettier-ignore
      if (kept) {
        await tools.read(name)
        await tools.write(name, text)
      } else await p.step(turn.runId, name, text)
    await p.h.finish(turn, 'Done.')
    expect((await p.go(turn.messageId, 'undone')).json()).toMatchObject({ state: 'undone' })
    expect([p.read('a.md'), p.read('b.md')]).toEqual(['one\n', 'one\n'])
    expect((await p.go(turn.messageId, 'stands')).json()).toMatchObject({ state: 'stands' })
    expect([p.read('a.md'), p.read('b.md')]).toEqual(['one\n', 'two\n'])
  }
})

test('killed between the write and its step: the card tells of the file all the same; before the write it tells of nothing', async () => {
  const p = place()
  for (const [after, count] of [
    [true, 1],
    [false, 0],
  ] as const) {
    // prettier-ignore
    p.write('a.md', 'one\n')
    const turn = await p.turn()
    // Read, read again for the copy, note, write.
    const { step } = mortal(4, after)
    const tools = toolsOf(p, turn.runId, () => 'told', step)
    await tools.read('a.md')
    await expect(tools.write('a.md', 'two\n')).rejects.toThrow()
    await p.h.finish(turn, 'Done.')
    expect(p.read('a.md')).toBe(after ? 'two\n' : 'one\n')
    const answer = await p.h.send('GET', p.url(turn.messageId))
    if (count === 0) expect(answer.statusCode).toBe(404)
    else {
      expect(answer.json()).toMatchObject({ count, state: 'stands', files: [{ path: 'a.md', lines: ['-one', '+two'] }] }) // prettier-ignore
      expect((await p.go(turn.messageId, 'undone')).statusCode).toBe(200)
      expect(p.read('a.md')).toBe('one\n')
    }
  }
})

test('U4-12e: a file that may hold a key is not copied, by its name or by what is in it, before or after; the card says so', async () => {
  const p = place()
  const key = madeUpKey('Kept')
  const why = (name: string) =>
    `Can’t be undone here: “${name}” may hold a key, so Score kept no copy of it.`
  for (const [name, from, to] of [
    ['a.md', `x = ${key}\n`, 'x = env\n'],
    ['b.md', 'x = env\n', `x = ${key}\n`],
    ['c.md', '-----BEGIN PRIVATE KEY-----\nabc\n', 'gone\n'],
    ['auth.json.md', 'fine\n', `{ "token": "${key}" }`],
  ] as const) {
    p.write(name, from)
    const id = await p.overwrite(name, to)
    expect(await p.of(id)).toMatchObject({ state: 'unknown', reason: why(name) })
    expect((await p.go(id, 'undone')).statusCode).toBe(409)
    expect(p.read(name)).toBe(to)
  }
  // The key came with a later write: the copy of before goes too.
  p.write('d.md', 'one\n')
  const id = await p.run(async (tools) => {
    await tools.read('d.md')
    await tools.write('d.md', 'two\n')
    // What was there, and what the run left.
    expect(copiesIn(p.at.home)).toHaveLength(2)
    await tools.write('d.md', key)
  })
  expect((await p.of(id)).reason).toBe(why('d.md'))
  expect(copiesIn(p.at.home)).toEqual([])
})

test('U4-12e: the earlier text is in no table, event or log, and an answer has only the lines around a change', async () => {
  const p = place()
  p.write('a.md', 'only-here-1\n2\n3\n4\nnear-5\nchange me\n')
  const id = await p.run((tools) => tools.edit('a.md', 'change me', 'changed'))
  const said: unknown[] = []
  for (const name of ['log', 'info', 'warn', 'error'] as const)
    vi.spyOn(console, name).mockImplementation((...args) => void said.push(args))
  const answers = [await p.of(id), await p.h.ok('GET', `${p.url(id)}/file?path=a.md`)]
  for (const to of ['undone', 'stands', 'undone']) {
    const answer = await p.h.send('POST', p.url(id), { to }, { 'idempotency-key': `key-${to}` })
    // It is stored for a day, so the lines of the comparison aren't in it; the numbers are.
    expect(answer.json()).toMatchObject({ files: [{ lines: [], more: true, added: 1, removed: 1 }] }) // prettier-ignore
  }
  answers.push(await p.of(id), await p.h.ok('GET', `${p.url(id)}/file?path=a.md`))
  vi.restoreAllMocks()
  expect(JSON.stringify(answers)).toContain('near-5')
  expect(JSON.stringify(answers)).not.toContain('only-here-1')
  const { sqlite } = p.at.db
  const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
  const rows = tables.flatMap(({ name }) => sqlite.prepare(`SELECT * FROM "${String(name)}"`).all())
  expect(JSON.stringify(rows)).toContain('key-undone')
  expect(JSON.stringify([rows, p.h.events, said])).not.toMatch(/only-here-1|near-5|change me/)
  expect(copiesIn(p.at.home).map(String).sort()).toEqual([
    'only-here-1\n2\n3\n4\nnear-5\nchange me\n',
    'only-here-1\n2\n3\n4\nnear-5\nchanged\n',
  ])
})

test('without room, without a disk, and after its days there is a sentence instead of an undo', async () => {
  const p = place()
  const reasonAfter = async (limits: { run: number; all: number } | undefined, names: string[]) => {
    const turn = await p.turn()
    const { db, home, clock, own } = p.at
    const at = { db, home: path.join(home, '.score'), clock: () => clock.now }
    const notes = createRunTexts({ ...at, onError: () => undefined, ...(limits && { limits }) })
    const tools = filesIn(own, quickSandbox(own, () => 'told'), turn.runId, notes) // prettier-ignore
    for (const name of names) {
      p.write(name, 'one\n')
      await tools.read(name)
      expect(await tools.write(name, 'two\n')).toMatchObject({ state: 'ok' })
    }
    await p.h.finish(turn, 'Done.')
    return { id: turn.messageId, reason: (await p.of(turn.messageId)).reason }
  }
  const NO_ROOM = 'Can’t be undone here: Score had no room to keep what was in “b.md” before.'
  // A copy of these four letters takes about six bytes.
  const small = await reasonAfter({ run: 9, all: 1000 }, ['a.md', 'b.md'])
  expect(small.reason).toBe(NO_ROOM)
  // Of all runs together the oldest make room.
  const first = await reasonAfter(undefined, ['b.md'])
  expect(first.reason).toBeNull()
  p.at.clock.now += 1000
  const second = await reasonAfter({ run: 1000, all: 9 }, ['c.md'])
  expect(second.reason).toBeNull()
  expect((await p.of(first.id)).reason).toBe(NO_ROOM)
  expect(copiesIn(p.at.home)).toHaveLength(1)

  // The store is a file, so no copy can be made: the agent's write goes on.
  const base = path.join(p.at.home, '.score/code/before')
  fs.renameSync(base, `${base}-away`)
  fs.writeFileSync(base, '')
  expect((await reasonAfter(undefined, ['d.md'])).reason).toBe(
    'Can’t be undone here: Score couldn’t keep what was in “d.md” before.',
  )
  // What the run left can't be kept either, and without that nothing is undone.
  fs.rmSync(base)
  fs.renameSync(`${base}-away`, base)
  const made = await p.run((tools) => tools.write('e.md', 'new\n'))
  fs.renameSync(base, `${base}-away`)
  fs.writeFileSync(base, '')
  const refused = await p.go(made, 'undone')
  expect([refused.statusCode, refused.body]).toEqual([409, expect.stringContaining('couldn’t keep a copy')]) // prettier-ignore
  expect(p.read('e.md')).toBe('new\n')
  fs.rmSync(base)
  fs.renameSync(`${base}-away`, base)
  p.at.errors.length = 0

  p.at.clock.now += KEEP_COPY_MS + 1
  await p.frame(p.at.db.sqlite.prepare('SELECT run_id FROM message_runs WHERE message_id = ?').get(second.id)!['run_id'] as string, 'c.md', 'Edited c.md') // prettier-ignore
  expect((await p.of(second.id)).reason).toBe(
    'Can’t be undone here: Score kept what was in “c.md” for 7 days, or until it needed the room.',
  )
})

test('U4-12f: copies go after their days, with the chat, the agent and the folder, and never while the run goes on', async () => {
  const p = place()
  const kept = () => [p.rows().length, copiesIn(p.at.home).length]
  const sql = (text: string, ...values: string[]) => p.at.db.sqlite.prepare(text).run(...values)
  p.write('a.md', 'one\n')
  const id = await p.overwrite('a.md', 'two\n')
  expect(await p.tidy()).toBe(0)
  expect(kept()).toEqual([1, 2])
  // Its chat is deleted: a person may still take that back for a while.
  sql('UPDATE messages SET deleted_at = ? WHERE id = ?', new Date(p.at.clock.now).toISOString(), id)
  await p.tidy()
  expect(kept()).toEqual([1, 2])
  p.at.clock.now += 2 * 60 * 60_000
  await p.tidy()
  expect(kept()).toEqual([0, 0])

  // The days: first the copy, later the row.
  await p.overwrite('a.md', 'three\n')
  p.at.clock.now += 7 * DAY + 1
  await p.tidy()
  expect(kept()).toEqual([1, 0])
  p.at.clock.now += 23 * DAY
  await p.tidy()
  expect(kept()).toEqual([0, 0])

  // Killed between the copy and its row.
  await p.texts.copies.put('f'.repeat(64), 'left')
  await p.tidy()
  expect(kept()).toEqual([0, 1])
  p.at.clock.now += 2 * 60 * 60_000
  await p.tidy()
  expect(kept()).toEqual([0, 0])

  // Another folder now. While its disk is away nobody knows, so it stays.
  await p.overwrite('a.md', 'four\n')
  sql("DELETE FROM workspaces WHERE id = 'twin'")
  const away = `${p.at.own}-away`
  fs.renameSync(p.at.own, away)
  await p.tidy()
  expect(kept()).toEqual([1, 2])
  fs.renameSync(away, p.at.own)
  p.at.team.get('builder')!.cwd = p.at.site
  await p.tidy()
  expect(kept()).toEqual([0, 0])
  p.at.team.get('builder')!.cwd = p.at.own

  // The agent is removed while it works: only then, when its run is over.
  const turn = await p.turn()
  const tools = toolsOf(p, turn.runId)
  await tools.read('a.md')
  await tools.write('a.md', 'five\n')
  storeProfile(p.at.db, 'builder', 'score')
  sql("UPDATE agent_profiles SET removed_at = ? WHERE id = 'builder'", new Date(p.at.clock.now).toISOString()) // prettier-ignore
  await p.tidy()
  expect(kept()).toEqual([1, 2])
  sql("UPDATE runs SET status = 'completed'")
  await p.tidy()
  expect(kept()).toEqual([0, 0])
  expect(p.read('a.md')).toBe('five\n')
})
