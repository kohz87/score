import { expect, test } from 'vitest'
import { decideApproval } from '../../src/domain/approval-decision.ts'
import { recoverRuns } from '../../src/runtimes/score/recovery.ts'
import { approvalMessage } from '../../src/telegram/approval-text.ts'
import { all, asksWorld, type AsksWorld } from './asks-helpers.ts'
import { engineSuite } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'

// How a list ends when Score does, and what else can be sent to it (RT.R3-31).
engineSuite()

const states = (w: AsksWorld) => w.asked()[0]!.list!.calls.map(({ state }) => state)

test('Score restarts while a list waits: the card is over, and a yes that comes later does nothing', async () => {
  const w = await asksWorld()
  void w.trash(1, 2)
  const card = await w.card()
  await recoverRuns(w.db, w.ingest)
  expect(w.asked()[0]).toMatchObject({ closedReason: 'restarted' })
  expect(await w.answer('once', { ticked: all(card) })).toBe(false)
  await tick()
  expect([w.sent(), w.gmail.trashed, w.confirms()]).toEqual([[], [], []])
})

test('Score restarts in the middle of a list: what ran is unknown, the rest didn’t start, and nothing goes out again', async () => {
  const w = await asksWorld()
  await w.find()
  const step = w.trash(1, 2, 3)
  const card = await w.card()
  await w.press('once', { ticked: all(card) })
  await w.pressGmail()
  await step
  // As the restart finds them: the second was on its way, and the third had not begun.
  w.db.tx((sqlite) =>
    sqlite.exec(
      `UPDATE approval_list_calls SET state = CASE n WHEN 2 THEN 'running' ELSE 'waiting' END, note = NULL WHERE n > 1`,
    ),
  )
  const before = w.sent().length
  await recoverRuns(w.db, w.ingest)
  expect(states(w)).toEqual(['done', 'unknown', 'failed'])
  expect(w.asked()[0]!.list!.calls[1]!.note).toContain('nobody knows')
  expect(w.sent()).toHaveLength(before)
})

test('through the way of every answer: without ticks nothing is decided, and the card still waits', async () => {
  const w = await asksWorld()
  await w.find()
  const step = w.trash(1, 2)
  const card = await w.card()
  const deps = {
    db: w.db,
    ingest: w.ingest,
    outbox: w.outbox,
    disabled: () => [],
    clock: w.clock.now,
  }
  const press = (list?: { ticked: number[] }) =>
    decideApproval(deps, { approvalId: card.id, choice: 'once', ...(list && { list }) })
  // So does a page, a telephone or a Telegram that knows no lists.
  await expect(press()).rejects.toMatchObject({ status: 400 })
  expect(w.asked()[0]).toMatchObject({ status: 'pending', actionable: true })
  await press({ ticked: [2] })
  await w.outbox.runOnce()
  await w.pressGmail()
  await step
  expect(states(w)).toEqual(['left_out', 'done'])
})

test('Telegram gets no list and no question of a server: its two buttons can’t say which', async () => {
  const list = await asksWorld()
  void list.trash(1, 2)
  const asks = await asksWorld({ level: 'run' })
  void asks.trash(1)
  for (const card of [await list.card(), await asks.card()])
    expect(approvalMessage(card, 'Builder', null)).toBeNull()
})
