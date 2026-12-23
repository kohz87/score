import fs from 'node:fs'
import path from 'node:path'
import type { CodeRunChanges } from '@score/contract'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { createRunChanges, type RunChanges } from '../../src/code/run-changes.ts'
import { tidyCode } from '../../src/code/tidy.ts'
import { recordFrame } from '../../src/domain/watch-frames.ts'
import { diffOf } from '../../src/hermes/fake/samples/code/repo.ts'
import { registerCodeChangesRoutes } from '../../src/http/code-changes.ts'
import { commentPlace } from './comment-helpers.ts'
import { AGENT } from './helpers.ts'

// RT.U4-9: "Changed 2 files" under a message, and undoing that, over the real routes, files and stored steps.

const open: RunChanges[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})

function changesPlace() {
  const h = commentPlace()
  const { at } = h
  const tell = { tell: (key: string) => at.changed.tell(key) }
  const changes = createRunChanges({
    ...{ db: at.db, ingest: at.ingest, folders: at.folders, agents: at.agents, changed: tell },
    onError: (error) => void at.errors.push(error),
  })
  open.push(changes)
  registerCodeChangesRoutes(at.app, { db: at.db, changes, clock: () => at.clock.now })
  let n = 0
  const settle = async () => {
    await at.ingest.drain()
    await at.ingest.flushListeners()
    await changes.idle()
  }
  const file = (name: string) => path.join(at.own, name)
  const read = (name: string) =>
    fs.existsSync(file(name)) ? fs.readFileSync(file(name), 'utf8') : null
  const write = (name: string, text: string | null) =>
    text === null ? fs.rmSync(file(name), { force: true }) : h.file(name, text)
  const url = (id: string) => `/api/code/messages/${encodeURIComponent(id)}/changes`
  return {
    ...{ h, at, changes, settle, read, write, url },
    /** A turn of builder that begins. */
    async turn() {
      h.file('talk.txt', 'x\n')
      await h.add(AGENT, { path: 'talk.txt', line: 1, lineText: 'x', sendTo: 'builder' })
      return h.start()
    },
    /** A step: the file is written, then its frame is stored. */
    async step(runId: string, name: string, to: string | null, named = name, diff?: string) {
      const before = read(name)
      write(name, to)
      const shown = diff ?? diffOf(name, before ?? undefined, to ?? undefined)
      await at.ingest.submit({
        ...{ source: 'test', identity: `step:${(n += 1)}` },
        apply: ({ sqlite, now }) => [
          {
            type: 'watch.frame',
            data: recordFrame(sqlite, {
              ...{ agentId: 'builder', runId, at: now, callKey: null, surface: 'editor' },
              payload: { path: named, diff: shown, language: null },
              caption: `Edited ${named}`,
            }),
          },
        ],
      })
      await settle()
    },
    of: (id: string) => h.ok<CodeRunChanges>('GET', url(id)),
    go: (id: string, to: 'undone' | 'stands') => h.send('POST', url(id), { to }),
  }
}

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
    ...{ folder: AGENT, count: 2, state: 'stands' },
    files: [
      { path: 'a.ts', inside: true, lines: [' one', '-two', '+TWO'], more: false },
      { path: 'src/new.ts', inside: true, lines: ['+new'], more: false },
    ],
  })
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
