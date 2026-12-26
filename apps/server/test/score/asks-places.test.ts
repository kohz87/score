import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { decideApproval } from '../../src/domain/approval-decision.ts'
import { approvalMessage } from '../../src/telegram/approval-text.ts'
import { botOf, saveBot } from '../../src/telegram/store.ts'
import { lookForWaiting } from '../../src/telegram/waiting.ts'
import { asksWorld, type AsksWorld } from './asks-helpers.ts'
import { AT, engineSuite, rows } from './engine-helpers.ts'

// Every place where a connector's card can be answered shows the names that are stored with it, or can't answer (decision 228,
// R3-31s): a yes there may answer the server's question about that subject and that sender too. The page's places are in
// `approval-places.test.tsx` of the web.
engineSuite()

const SRC = join(import.meta.dirname, '../../src')
const filesWith = (words: RegExp) =>
  readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && words.test(readFileSync(join(SRC, file), 'utf8')))
    .sort()

test('an answer comes in at three places only, the route of the page, Telegram and a linked phone, and all go through the ticks', () => {
  expect(filesWith(/\bdecideApproval\(/)).toEqual([
    ...['app-phone.ts', 'app-telegram.ts'],
    ...['domain/approval-decision.ts', 'http/approvals.ts'],
  ])
  // A phone says which calls were read, signed with its owner's finger (`phone/app-lists.test.ts`).
  expect(filesWith(/\bdeps\.decide\(/)).toEqual(['phone/api/waiting.ts'])
  expect(filesWith(/\bpressList\(/)).toEqual([
    ...['domain/approval-decision.ts', 'domain/approval-lists.ts'],
  ])
  // Nothing else writes a tick, or an answer that waits to be delivered.
  expect(filesWith(/SET ticked =/)).toEqual(['domain/approval-lists.ts'])
  expect(filesWith(/INSERT INTO approval_deliveries/)).toEqual(['domain/approval-decision.ts'])
})

/** As any place that knows nothing of names: a page from before, a script, a Telegram that forgot to look. */
const blindly = (w: AsksWorld, approvalId: string, choice: 'once' | 'session') =>
  decideApproval(
    ...([
      { db: w.db, ingest: w.ingest, outbox: w.outbox, disabled: () => [], clock: w.clock.now },
      { approvalId, choice },
    ] as const),
  )

test('a yes that doesn’t say which call was shown is none where the call has names, and a kept question isn’t answered by it', async () => {
  const w = await asksWorld()
  await w.find()
  const first = w.trash(15)
  await w.card()
  await w.press('once')
  await w.pressGmail(true)
  await first
  const step = w.trash(1)
  const card = await w.card()
  expect(card.list!.calls[0]!.names).toHaveLength(1)
  for (const choice of ['once', 'session'] as const)
    await expect(blindly(w, card.id, choice)).rejects.toMatchObject({ status: 400 })
  expect((await w.card()).id).toBe(card.id)
  expect([w.confirms().length, w.gmail.trashed]).toEqual([1, [w.ids[14]]])
  // The page, which shows them, is enough.
  await w.press('once')
  await step
  expect(w.gmail.trashed).toEqual([w.ids[14], w.ids[0]])
})

test('Telegram has no buttons for a call with names: only a line that something waits, and where', async () => {
  for (const known of [true, false]) {
    const w = await asksWorld()
    if (known) await w.find()
    void w.trash(1)
    const card = await w.card()
    expect(card.list!.calls[0]!.names).toHaveLength(known ? 1 : 0)
    // Without names the message is the whole of the card.
    expect(approvalMessage(card, 'Builder', null) === null).toBe(known)
    if (!known) continue
    // The run belongs to the agent's own chat; the message that began it isn't needed here.
    w.sqlite.exec('PRAGMA foreign_keys = OFF')
    w.sqlite
      .prepare(
        `INSERT INTO message_runs (turn_id, message_id, parent_message_id, room_id, job_id, agent_id, chain_id, hop, state, run_id, created_at, input, agents)
         SELECT 't', 'm', 'm', room_id, id, 'builder', 'm', 0, 'active', 'r', 'now', '', '[]' FROM jobs WHERE id = ?`,
      )
      .run(w.run.jobId)
    w.db.tx((sqlite) => {
      const bot = { id: 7, username: 'made_up_bot', name: 'Made up' }
      saveBot(sqlite, bot, { sealed: 'x', webhook: false, now: AT })
      sqlite.exec(
        "UPDATE telegram_bot SET may_decide = 1, user_id = 5, user_name = 'Me', linked_at = 'now', send_since = ''",
      )
      lookForWaiting(sqlite, botOf(sqlite)!, { now: w.clock.now() })
    })
    const out = rows(w.db, 'SELECT * FROM telegram_outbox')
    expect(out).toHaveLength(1)
    const said = JSON.stringify(out[0])
    expect(said).toMatch(/waits for your approval in .+\. Open Score to answer\./)
    expect(said).not.toContain('Winter sale')
    expect(said).not.toContain(w.ids[0])
    expect(rows(w.db, 'SELECT * FROM telegram_buttons')).toEqual([])
  }
})
