import fc from 'fast-check'
import { copyFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { createIngest } from '../../src/hub/ingest.ts'
import type { ScoreEngine } from '../../src/engines/registry.ts'
import { ServerLifecycle } from '../../src/start-server-lifecycle.ts'
import { chatTexts, entriesOf, rows, runRow } from './engine-helpers.ts'
import {
  addAgent,
  calls,
  databaseFiles,
  newChat,
  openCallsOf,
  runsIn,
  say,
  settled,
  shown,
  start,
  stop,
  until,
} from './join-helpers.ts'

const RESTARTED = 'Score restarted while I was answering.'
/** `score.close` may wait 5 s for a call that doesn't listen; a listening one ends at once. */
const CLOSE_MS = 8000

test('13 #29, #5, R2-12a: the server stops or crashes anywhere in a turn, and the next start leaves nothing open', async () => {
  const joined = await start()
  await addAgent(joined)
  const seen = new Set<string>()
  let current = joined
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 0, max: 1200 }),
      fc.boolean(),
      fc.constantFrom('[fake:slow] please', 'Hello', '[fake:rate-limit] please'),
      async (after, crash, text) => {
        const { home, server } = current
        const chat = await newChat(current)
        const { message } = await current.api<{ message: { id: string } }>(
          'POST',
          `/api/rooms/${chat.roomId}/messages`,
          { text, jobId: chat.id },
        )
        await wait(after)
        const saved = join(home, '..', 'crashed.db')
        if (crash) {
          rmSync(saved, { force: true })
          server.db.sqlite.prepare('VACUUM INTO ?').run(saved)
        }
        const read = (db: typeof server.db) =>
          rows(db, 'SELECT run_id FROM message_runs WHERE parent_message_id = ?', message.id)[0]
        const runBefore = read(server.db)?.['run_id'] as string | null
        const textBefore = runBefore ? chatTexts(server.db, runBefore).join('') : ''
        const doneBefore = runBefore ? runRow(server.db, runBefore)['status'] : null

        const began = Date.now()
        await stop(current)
        expect(Date.now() - began).toBeLessThan(CLOSE_MS)
        if (crash) {
          for (const path of databaseFiles(home)) rmSync(path)
          copyFileSync(saved, join(home, 'score.db'))
        }

        const before = runsIn(home)
        current = await start(home)
        const { db } = current.server
        // Nothing that was open stays open, and only a turn that had no run yet gets one now.
        const run = await until(() => read(db)?.['run_id'] as string | null)
        if (runBefore) expect(run).toBe(runBefore)
        const row = await settled(current, run)
        expect(openCallsOf(current, before)).toEqual([])
        expect(
          rows(db, 'SELECT 1 FROM runs WHERE score_turn_id = ?', turnOf(db, run)),
        ).toHaveLength(1)
        // No call twice: a second one only after a rate limit, which costs nothing.
        const paid = calls(current, run).filter((call) => call['outcome'] !== 'rejected')
        expect(paid.length).toBeLessThanOrEqual(1)

        const now = shown(current, run)
        if (doneBefore === 'completed') expect(now).toBe(textBefore)
        if (doneBefore === 'running') {
          expect(now.startsWith(textBefore.trimEnd())).toBe(true)
          expect(row['status']).toMatch(/^(interrupted|completed)$/)
          if (row['status'] === 'interrupted') {
            expect(now).toContain(RESTARTED)
            // What the person read is what the next turn of this chat remembers.
            const said = entriesOf(db, run).filter(([role]) => role === 'assistant')
            if (textBefore.trim()) expect(said).toHaveLength(1)
            // Nobody knows what a call that was cut off cost.
            if (paid.length) expect(row['cost_usd']).toBeNull()
          }
        }
        seen.add(`${crash ? 'crash' : 'stop'}:${String(row['status'])}`)
      },
    ),
    {
      numRuns: 8,
      endOnFailure: true,
      // The two that must be there: in the middle of the text, both ways.
      examples: [
        [700, true, '[fake:slow] please'],
        [700, false, '[fake:slow] please'],
      ],
    },
  )
  expect([...seen]).toEqual(expect.arrayContaining(['crash:interrupted', 'stop:interrupted']))
  // The chat goes on after all of it.
  const chat = await newChat(current)
  expect(await settled(current, await say(current, chat, 'Still there?'))).toMatchObject({
    status: 'completed',
  })
}, 120_000)

const turnOf = (db: Parameters<typeof rows>[0], runId: string) =>
  String(runRow(db, runId)['score_turn_id'])

test('nine agents asked at once: eight answer, the ninth waits, also over a restart, and answers once', async () => {
  const joined = await start()
  const asked: string[] = []
  for (let n = 0; n < 9; n++) {
    // A chat has one reply at a time, so each needs an agent of its own.
    await addAgent(joined, `helper-${n}`)
    const chat = await newChat(joined, `helper-${n}`)
    const { message } = await joined.api<{ message: { id: string } }>(
      'POST',
      `/api/rooms/${chat.roomId}/messages`,
      { text: n < 8 ? '[fake:slow] please' : 'the ninth', jobId: chat.id },
    )
    asked.push(message.id)
  }
  const runOf = (db: Parameters<typeof rows>[0], message: string) =>
    rows(db, 'SELECT run_id FROM message_runs WHERE parent_message_id = ?', message)[0]?.[
      'run_id'
    ] as string | null
  await until(() => asked.slice(0, 8).every((id) => runOf(joined.server.db, id)))
  expect(runOf(joined.server.db, asked[8]!)).toBeNull()
  await stop(joined)
  const again = await start(joined.home)
  const ninth = await until(() => runOf(again.server.db, asked[8]!))
  expect(await settled(again, ninth)).toMatchObject({ status: 'completed' })
  expect(calls(again, ninth)).toHaveLength(1)
  for (const id of asked.slice(0, 8))
    expect(await settled(again, runOf(again.server.db, id)!)).toMatchObject({
      status: 'interrupted',
    })
}, 60_000)

test('close while a price check and a recovery are running: both are waited for before the database closes', async () => {
  const order: string[] = []
  const slow = (name: string) => async () => {
    await wait(50)
    order.push(name)
  }
  const lifecycle = new ServerLifecycle()
  lifecycle.priceJob = {
    loadBundled() {},
    start() {},
    checkNow: async () => ({ ok: true }),
    stop: slow('price check'),
  }
  lifecycle.score = { close: slow('score') } as unknown as ScoreEngine
  lifecycle.outbox = { stop: slow('outbox') } as unknown as typeof lifecycle.outbox
  lifecycle.ingest = { close: slow('ingest') } as unknown as ReturnType<typeof createIngest>
  lifecycle.db = { close: () => order.push('database') } as unknown as typeof lifecycle.db
  await Promise.all([lifecycle.close(), lifecycle.close()])
  expect(order).toHaveLength(5)
  const at = (name: string) => order.indexOf(name)
  expect(at('score')).toBeLessThan(at('outbox'))
  expect(at('outbox')).toBeLessThan(at('ingest'))
  expect(at('price check')).toBeLessThan(at('ingest'))
  expect(order.at(-1)).toBe('database')
})
