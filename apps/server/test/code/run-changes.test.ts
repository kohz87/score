import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { tidyCode } from '../../src/code/tidy.ts'
import { diffOf } from '../../src/fake/samples/code/repo.ts'
import { insertRow } from '../db-helpers.ts'
import { changesPlace } from './changes-helpers.ts'
import { AGENT } from './helpers.ts'

// RT.U4-9: "Changed 2 files" under a message, and undoing that, over the real routes, files and stored steps.

test('two files: undone, brought back, and undone again; the folder is told', async () => {
  const p = changesPlace()
  p.write('a.ts', 'one\ntwo\n')
  const { messageId, runId, agentId } = await p.turn()
  await p.step(runId, 'a.ts', 'one\nTWO\n')
  // By the agent's own name for the folder.
  await p.step(runId, 'src/new.ts', 'new\n', path.join(p.at.own, 'src/new.ts'))
  expect((await p.of(messageId)).state).toBe('unknown')
  await p.h.finish({ runId, agentId }, 'Done.')
  expect(await p.of(messageId)).toEqual({
    ...{ folder: AGENT, count: 2, state: 'stands', reason: null, commands: false },
    files: [
      {
        path: 'a.ts',
        inside: true,
        lines: [' one', '-two', '+TWO'],
        more: false,
        added: 1,
        removed: 1,
      },
      { path: 'src/new.ts', inside: true, lines: ['+new'], more: false, added: 1, removed: 0 },
    ],
  })
  const { diff } = await p.h.ok<{ diff: string }>('GET', `${p.url(messageId)}/file?path=a.ts`)
  expect(diff).toContain('@@ -1,2 +1,2 @@\n one\n-two\n+TWO')
  expect((await p.h.send('GET', `${p.url(messageId)}/file?path=../a.ts`)).statusCode).toBe(404)
  await p.at.clock.pass(5000)
  p.at.told.length = 0
  for (let round = 0; round < 2; round += 1) {
    expect((await p.go(messageId, 'undone')).json()).toMatchObject({ state: 'undone' })
    expect([p.read('a.ts'), p.read('src/new.ts')]).toEqual(['one\ntwo\n', null])
    // Pressed twice, or in two windows: it is so already.
    expect((await p.go(messageId, 'undone')).json()).toMatchObject({ state: 'undone' })
    expect((await p.of(messageId)).state).toBe('undone')
    expect((await p.go(messageId, 'stands')).json()).toMatchObject({ state: 'stands' })
    expect([p.read('a.ts'), p.read('src/new.ts')]).toEqual(['one\nTWO\n', 'new\n'])
  }
  await p.at.clock.pass(5000)
  expect(p.at.told.map(({ ref }) => ref)).toContain(AGENT)
  expect(p.at.errors).toEqual([])
})

test('changed since, one of two: nothing is undone, and it says so', async () => {
  const p = changesPlace()
  p.write('a.ts', 'a\n')
  p.write('b.ts', 'b\n')
  const turn = await p.turn()
  await p.step(turn.runId, 'a.ts', 'A\n')
  await p.step(turn.runId, 'b.ts', 'B\n')
  await p.h.finish(turn, 'Done.')
  p.write('b.ts', 'B\nmine\n')
  expect((await p.of(turn.messageId)).state).toBe('changed')
  const answer = await p.go(turn.messageId, 'undone')
  expect([answer.statusCode, answer.json()]).toMatchObject([409, { error: { message: 'Changed since. Look in Code.' } }]) // prettier-ignore
  expect([p.read('a.ts'), p.read('b.ts')]).toEqual(['A\n', 'B\nmine\n'])
})

test('a run nobody can undo: written whole, outside the folder, without a noted end, too long ago', async () => {
  const p = changesPlace()
  p.write('a.ts', 'old\n')
  const turn = await p.turn()
  const whole = '--- a.ts\n+++ a.ts\n@@ -0,0 +1 @@\n+new\n'
  await p.step(turn.runId, 'a.ts', 'new\n', 'a.ts', whole)
  await p.h.finish(turn, 'Done.')
  expect(await p.of(turn.messageId)).toMatchObject({ state: 'unknown', files: [{ inside: true }] })
  expect((await p.go(turn.messageId, 'undone')).statusCode).toBe(409)

  const away = await p.turn()
  await p.step(away.runId, 'x', null, '/etc/hosts', diffOf('hosts', 'a\n', 'b\n'))
  await p.h.finish(away, 'Done.')
  expect(await p.of(away.messageId)).toMatchObject({
    ...{ state: 'unknown', files: [{ path: '/etc/hosts', inside: false }] },
  })

  const last = await p.turn()
  await p.step(last.runId, 'a.ts', 'newer\n')
  await p.h.finish(last, 'Done.')
  expect((await p.of(last.messageId)).state).toBe('stands')
  tidyCode(p.at.db, { now: Date.now() + 31 * 24 * 60 * 60 * 1000 })
  expect((await p.of(last.messageId)).state).toBe('unknown')

  // A message that changed nothing, and one that isn't there.
  const quiet = await p.turn()
  await p.h.finish(quiet, 'Nothing to do.')
  for (const id of [quiet.messageId, 'nobody'])
    expect((await p.h.send('GET', p.url(id))).statusCode).toBe(404)
})

test('where a job’s file lies: by any name the agent gave it, and nothing for one Score doesn’t open', async () => {
  const p = changesPlace()
  const { runId } = await p.turn()
  await p.step(runId, 'src/a.ts', 'a\n')
  const place = (run: string, name: string) =>
    p.h.send('GET', `/api/code/runs/${encodeURIComponent(run)}/place?path=${encodeURIComponent(name)}`) // prettier-ignore
  const found = { folder: AGENT, path: 'src/a.ts' }
  expect((await place(runId, 'src/a.ts')).json()).toEqual(found)
  expect((await place(runId, path.join(p.at.own, 'src/a.ts'))).json()).toEqual(found)
  for (const other of ['/etc/passwd', '../a.ts', '.env'])
    expect((await place(runId, other)).statusCode, other).toBe(404)
  expect((await place('nobody', 'src/a.ts')).statusCode).toBe(404)
})

test('U4-9a: whatever is done to the files after a run, undoing it takes none of that away', async () => {
  const p = changesPlace()
  const names = ['a.ts', 'b.ts'] as const
  const text = fc
    .array(fc.constantFrom('one', 'two', '}'), { minLength: 1, maxLength: 5 })
    .map((lines) => `${lines.join('\n')}\n`)
  const on = fc.record({ name: fc.constantFrom(...names), to: fc.option(text) })
  const met = { undone: 0, refused: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.tuple(fc.option(text), fc.option(text)),
      fc.array(on, { minLength: 1, maxLength: 3 }),
      fc.array(on, { maxLength: 2 }),
      async (start, steps, later) => {
        names.forEach((name, n) => p.write(name, start[n] ?? null))
        const turn = await p.turn()
        const touched = new Set<string>()
        for (const { name, to } of steps) {
          if (p.read(name) === to) continue
          await p.step(turn.runId, name, to)
          touched.add(name)
        }
        await p.h.finish(turn, 'Done.')
        const left = names.map(p.read)
        for (const { name, to } of later) p.write(name, to)
        const now = names.map(p.read)
        const same = names.every((name, n) => !touched.has(name) || now[n] === left[n])
        const { statusCode } = await p.go(turn.messageId, 'undone')
        const after = names.map(p.read)
        if (statusCode !== 200) {
          expect(after).toEqual(now)
          met.refused += 1
          return
        }
        expect(same).toBe(true)
        expect(after).toEqual(names.map((name, n) => (touched.has(name) ? start[n] : now[n])))
        met.undone += 1
      },
    ),
    { numRuns: 60 },
  )
  expect(Math.min(met.undone, met.refused)).toBeGreaterThan(5)
  expect(p.at.errors).toEqual([])
})

test('U4-9a: a file that changes while the others are being undone: these are put back', async () => {
  const p = changesPlace()
  p.write('a.ts', 'a\n')
  p.write('b.ts', 'b\n')
  const turn = await p.turn()
  await p.step(turn.runId, 'a.ts', 'A\n')
  await p.step(turn.runId, 'b.ts', 'B\n')
  await p.h.finish(turn, 'Done.')
  // Right after the first one was written, somebody saves the second.
  const { rename } = fs.promises
  fs.promises.rename = async (from, to) => {
    await rename(from, to)
    if (String(to).endsWith('/a.ts')) p.write('b.ts', 'mine\n')
  }
  try {
    expect((await p.go(turn.messageId, 'undone')).statusCode).toBe(409)
  } finally {
    fs.promises.rename = rename
  }
  expect([p.read('a.ts'), p.read('b.ts')]).toEqual(['A\n', 'mine\n'])
  expect((await p.of(turn.messageId)).state).toBe('changed')
})

// Decision 241: the agents of a goal work in a copy of the project; what is kept to undo a turn is of the project itself.
test('a turn in a copy of the project isn’t undone here, and the sentence says what to do', async () => {
  const p = changesPlace()
  p.write('a.ts', 'a\n')
  const turn = await p.turn()
  await p.step(turn.runId, 'a.ts', 'A\n')
  await p.h.finish(turn, 'Done.')
  p.at.db.sqlite.exec('PRAGMA foreign_keys = OFF')
  insertRow(p.at.db.sqlite, 'coding_agents', {
    ...{ id: 'builder', name: 'Builder', runtime: 'codex', workspace: p.at.own },
    ...{ permission: 'workspace-write', color: '#000000', shape: 'ball', created_at: '2026-01-01' },
  })
  p.at.db.sqlite
    .prepare('UPDATE message_runs SET work_copy = ? WHERE run_id = ?')
    .run(path.join(p.at.home, 'copy'), turn.runId)
  expect(await p.of(turn.messageId)).toMatchObject({
    state: 'unknown',
    reason:
      'Can’t be undone here: the work is in a copy of the project. Write in the chat what should go back.',
  })
  await p.go(turn.messageId, 'undone')
  expect(p.read('a.ts')).toBe('A\n')
})
