import fc from 'fast-check'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { liveMessages, messageRead, stillWaits } from '../../src/domain/live-messages.ts'
import { turnFiles } from '../../src/domain/turn-pictures.ts'
import type { CliRun } from '../../src/runtimes/coding/process-types.ts'
import { allEnded } from './coding-asks-helpers.ts'
import {
  addAgent,
  app,
  db,
  dir,
  ingest,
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

// LW2-g: a message written to an agent at work is read once by the turn at work, or answered once by the next one.

setupCodingRuntime()

/** A program that works until it is stopped, and says nothing. */
const working = (): CliRun => {
  let ended: (value: Awaited<CliRun['done']>) => void = () => undefined
  const done = new Promise<Awaited<CliRun['done']>>((resolve) => {
    ended = resolve
  })
  const stop = () =>
    ended({
      ...{ exitCode: null, signal: 'SIGINT', stopped: 'user', stderr: '', spawnError: null },
      ...{ leftovers: false, groupGone: true, streamComplete: true, streamLoss: [] },
    } as unknown as Awaited<CliRun['done']>)
  return { stop, done } as unknown as CliRun
}
const active = () =>
  db.sqlite.prepare("SELECT turn_id FROM message_runs WHERE state = 'active'").get()![
    'turn_id'
  ] as string
const live = () => db.read((sqlite) => liveMessages(sqlite, active()))
const inputs = () => live().map((one) => one.input.replace('@coder ', ''))
const read = async (n: number) => {
  const turnId = active()
  const one = live()[n]!
  await ingest.submit({
    ...{ source: 'coding:coder', identity: `test:${Math.random()}` },
    apply: ({ sqlite, now }) => messageRead(sqlite, turnId, one, now),
  })
  return one
}
const rowsWith = (messageId: string) =>
  db.sqlite
    .prepare(
      `SELECT t.state FROM turn_messages g JOIN message_runs t ON t.turn_id = g.turn_id WHERE g.message_id = ?`,
    )
    .all(messageId)
    .map((row) => row['state'])
const begin = async () => {
  await rebootWith({ program: working })
  await addAgent()
  await makeRoom()
  await say('@coder first')
  await expect.poll(() => runs()[0]?.status, { timeout: 10_000 }).toBe('running')
}
afterEach(async () => {
  for (const turn of db.sqlite
    .prepare("SELECT turn_id FROM message_runs WHERE state = 'pending'")
    .all())
    db.sqlite.prepare('DELETE FROM message_runs WHERE turn_id = ?').run(turn['turn_id']!)
  await request('POST', `/api/rooms/${roomId}/messages/${replies()[0]!.id}/stop`)
  await allEnded()
})

test('any order of writing and reading: each is waiting or read, never both, never twice', async () => {
  await begin()
  let n = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.oneof(fc.constant('write' as const), fc.nat(4)), { maxLength: 8 }),
      async (steps) => {
        const waiting = inputs()
        for (const step of steps) {
          if (step === 'write') {
            n += 1
            await say(`@coder message ${n}`)
            waiting.push(`message ${n}`)
          } else if (waiting.length > 0) {
            const at = step % waiting.length
            const one = await read(at)
            waiting.splice(at, 1)
            expect(rowsWith(one.messageId)).toEqual(['active'])
            expect(db.read((sqlite) => stillWaits(sqlite, one))).toBe(false)
            // Told twice by the program: nothing more happens.
            const again = db.sqlite.prepare('SELECT count(*) AS n FROM turn_messages').get()
            const turnId = active()
            await ingest.submit({
              ...{ source: 'coding:coder', identity: `test:${Math.random()}` },
              apply: ({ sqlite, now }) => messageRead(sqlite, turnId, one, now),
            })
            expect(db.sqlite.prepare('SELECT count(*) AS n FROM turn_messages').get()).toEqual(
              again,
            )
          }
          expect(inputs()).toEqual(waiting)
          for (const one of live()) expect(rowsWith(one.messageId)).toEqual(['pending'])
        }
      },
    ),
    { numRuns: 12 },
  )
}, 60_000)

test('while the agent or the team is paused nothing goes in', async () => {
  await begin()
  await say('@coder second')
  expect(inputs()).toEqual(['second'])
  db.sqlite
    .prepare('INSERT INTO agent_pauses (agent_id, paused_at) VALUES (?, ?)')
    .run('coder', '2026-01-01T00:00:00.000Z')
  expect(inputs()).toEqual([])
  db.sqlite.prepare('DELETE FROM agent_pauses').run()
  expect(inputs()).toEqual(['second'])
})

test('one for another folder or model isn’t read here, and nothing that was written after it', async () => {
  await begin()
  await say('@coder second')
  db.sqlite.prepare("UPDATE message_runs SET model = 'another' WHERE state = 'pending'").run()
  await say('@coder third')
  expect(inputs()).toEqual([])
})

test('AP-1: a picture written meanwhile goes in with the path of its file, also one without words', async () => {
  await begin()
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])
  const attachments = [{ mediaId: app.media!.store(bytes).mediaId, name: 'screen.png' }]
  const sent = await request('POST', `/api/rooms/${roomId}/messages`, { text: '', to: ['coder'], attachments }) // prettier-ignore
  expect(sent.statusCode, sent.body).toBe(200)
  const [one] = live()
  const path = /^Attached picture: (.+)$/m.exec(one!.input)![1]!
  expect(readFileSync(path)).toEqual(bytes)
  await read(0)
  const turn = db.read((sqlite) => turnFiles(sqlite, active()))
  expect(turn.map((picture) => picture.path)).toEqual([path])
})

test('AP-5: whatever folder the room gets meanwhile, only what is told where the program works goes in; the rest waits', async () => {
  await begin()
  const ids: (string | null)[] = [null]
  for (const name of ['one', 'two']) {
    const path = join(dir, name)
    mkdirSync(path)
    ids.push((await request('POST', '/api/workspaces', { name, path })).json().id)
  }
  let n = 0
  const met = { in: 0, waits: 0 }
  const step = fc.record({ folder: fc.nat(2), picture: fc.boolean() })
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 4 }), async (steps) => {
      for (const { folder, picture } of steps) {
        await request('PUT', `/api/rooms/${roomId}/workspace`, { workspaceId: ids[folder]! })
        const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ++n])
        const attachments = picture ? [{ mediaId: app.media!.store(bytes).mediaId }] : []
        await request('POST', `/api/rooms/${roomId}/messages`, { text: `m${n}`, to: ['coder'], attachments }) // prettier-ignore
        const now = live()
        for (const { input } of now)
          for (const [, path] of input.matchAll(/^Attached picture: (.+)$/gm)) {
            expect(path!.startsWith(`${workspace}/attachments/`)).toBe(true)
            expect(existsSync(path!)).toBe(true)
          }
        // Its folder is the room's of now: nobody's message goes to a program that is elsewhere.
        if (folder !== 0) expect(now).toEqual([])
        met[now.length > 0 ? 'in' : 'waits']++
      }
      db.sqlite.exec("DELETE FROM message_runs WHERE state = 'pending'")
    }),
    { numRuns: 15 },
  )
  expect(met.in).toBeGreaterThan(0)
  expect(met.waits).toBeGreaterThan(0)
}, 60_000)
