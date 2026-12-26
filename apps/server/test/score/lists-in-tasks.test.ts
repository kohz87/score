import { approvalReasons, OUTSIDE_READ, taskNeedsPerson } from '@score/contract'
import { beforeEach, describe, expect, test } from 'vitest'
import {
  noteStrangers,
  noteWeb,
  outsideReached,
} from '../../src/domain/connector-sign-in/strangers.ts'
import { waits } from '../../src/domain/looking/facts.ts'
import { attachRunMessage } from '../../src/domain/message-runs.ts'
import { taskAction } from '../../src/domain/score-tasks/actions.ts'
import { waitingNow } from '../../src/domain/score-tasks/finished.ts'
import { listTasks, project } from '../../src/domain/score-tasks/rows.ts'
import { waitingRows } from '../../src/domain/what-waits.ts'
import { finishRun, type RunEnd } from '../../src/runtimes/score/finish.ts'
import { approvalMessage } from '../../src/telegram/approval-text.ts'
import { all, asksWorld, type AsksWorld } from './asks-helpers.ts'
import { AT, engineSuite, rows, turnFor } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'

// Where decisions 228 (cards with a list, a server's own question) and 230 (tasks, words from outside) meet: what a card says of a
// run that words from outside had reached, and a task that waits for such a card. The page's half is in `RoomRequests-tasks.test.tsx`
// and `approval-places.test.tsx`.
engineSuite()

const reasons = approvalReasons

describe('a card of a run that words from outside had reached', () => {
  test('the first card of a clean run says nothing of it, every later one does, with its names', async () => {
    const w = await asksWorld()
    const first = w.trash(1)
    expect(outsideReached(w.sqlite, { jobId: w.run.jobId })).toBe(false)
    expect(reasons(await w.card())).not.toContain(OUTSIDE_READ)
    await w.press('deny')
    await first
    await w.find()
    void w.trash(1, 2)
    const card = await w.card()
    expect(reasons(card)).toContain(OUTSIDE_READ)
    expect(card.list!.calls.map(({ names }) => names[0]!.what)).toEqual(
      w.gmail.mails.slice(0, 2).map(({ subject }) => subject),
    )
    // The heading stays what is asked.
    expect(card.title).not.toContain(OUTSIDE_READ)
  })

  test('words of the web count as well', async () => {
    const w = await asksWorld()
    w.db.tx((tx) => noteWeb(tx, { jobId: w.run.jobId }))
    void w.trash(1)
    expect(reasons(await w.card())).toContain(OUTSIDE_READ)
  })

  test('so does the card with the server’s question', async () => {
    const w = await asksWorld({ level: 'run' })
    void w.trash(1)
    const card = await w.card()
    expect(card.list!.asks).toBe('server')
    expect(reasons(card)).toContain(OUTSIDE_READ)
  })

  test('Telegram says it where it can show the whole card, and offers nothing where names stand', async () => {
    const w = await asksWorld()
    w.db.tx((tx) => noteStrangers(tx, { jobId: w.run.jobId }))
    const first = w.trash(1)
    const plain = await w.card()
    expect(plain.list!.calls[0]!.names).toEqual([])
    expect(approvalMessage(plain, 'Builder', null)!.text).toContain(OUTSIDE_READ)
    await w.press('deny')
    await first
    await w.find()
    void w.trash(1)
    expect(approvalMessage(await w.card(), 'Builder', null)).toBeNull()
  })

  test('a yes needs its ticks as before, and frees only the lines that were ticked', async () => {
    const w = await asksWorld()
    await w.find()
    const step = w.trash(1, 2, 3)
    const card = await w.card()
    expect(reasons(card)).toContain(OUTSIDE_READ)
    for (const choice of ['once', 'session'] as const)
      await expect(w.decide(card.id, choice)).rejects.toMatchObject({ status: 400 })
    expect(w.sent()).toEqual([])
    await w.press('once', { ticked: [2] })
    await w.pressGmail()
    await step
    expect(w.gmail.trashed).toEqual([w.ids[1]])
    // The next call isn't covered by it.
    void w.trash(1)
    expect((await w.card()).list!.asks).toBe('score')
    expect(w.gmail.trashed).toEqual([w.ids[1]])
  })
})

describe('a question that was answered for good, in a run that words from outside had reached', () => {
  test('it answers through the press on a card that showed the names, and never without one', async () => {
    const w = await asksWorld()
    await w.find()
    const first = w.trash(15)
    await w.press('once', { ticked: all(await w.card()) })
    await w.pressGmail(true)
    await first
    expect(outsideReached(w.sqlite, { jobId: w.run.jobId })).toBe(true)
    expect(w.answered()).toHaveLength(1)
    // As decision 228 has it: the mark takes nothing from the press, and adds nothing to it.
    const second = w.trash(1, 2)
    const card = await w.card()
    expect(reasons(card)).toContain(OUTSIDE_READ)
    expect(w.confirms()).toHaveLength(1)
    await w.press('once', { ticked: [1] })
    await second
    expect(w.confirms()).toHaveLength(2)
    expect(w.confirms()[1]).toMatchObject({ approval_id: card.id, request_id: 'r:3:1' })
    expect(w.gmail.trashed).toEqual([w.ids[14], w.ids[0]])
    // Without Score's card there was no press: the person reads the question itself.
    w.sqlite.exec("UPDATE mcp_server_tools SET level = 'run' WHERE name = 'trash_thread'")
    void w.trash(3)
    expect((await w.card()).list!.asks).toBe('server')
    expect(w.confirms()).toHaveLength(2)
  })
})

/** The run of this world works on a task of the board. */
function onTask(w: AsksWorld): string {
  const turn = turnFor(w.db)
  const [row] = rows(w.db, 'SELECT * FROM message_runs WHERE turn_id = ?', turn.turnId)
  const id = 'st_1'
  w.db.tx((tx) => {
    attachRunMessage(tx, turn.turnId, 'r', AT)
    tx.prepare(
      `INSERT INTO score_tasks (id, n, title, status, assignee, created_by, origin, wanted, job_id, message_id, run_id, tries,
         created_at, updated_at, started_at)
       VALUES (?, 1, 'Tidy the mailbox', 'running', 'builder', 'you', 'person', 1, ?, ?, 'r', 1, ?, ?, ?)`,
    ).run(id, row!['job_id']!, row!['parent_message_id']!, AT, AT, AT)
    project(tx, id, AT)
  })
  return id
}
const now = (w: AsksWorld) => new Date(w.clock.now()).toISOString()
const board = (w: AsksWorld) => listTasks(w.sqlite, {}, now(w))[0]!

describe.each([
  ['a card with a list', 'ask', 'score'],
  ['a server’s question', 'run', 'server'],
] as const)('a task that waits for %s', (_what, level, asks) => {
  let w: AsksWorld
  let task: string
  let cardId: string
  beforeEach(async () => {
    w = await asksWorld({ level })
    task = onTask(w)
    void w.trash(1, 2)
    const card = await w.card()
    expect(card.list!.asks).toBe(asks)
    cardId = card.id
  })

  test('counts once, everywhere', () => {
    const at = board(w)
    // The board shows it under Needs you, by its card: the bell and the room know by the reference that both are one.
    expect(at).toMatchObject({ id: task, column: 'needs_you', hermesStatus: 'running' })
    expect(taskNeedsPerson(at)).toBe(true)
    expect(w.asked().at(-1)!.refs).toContainEqual({ kind: 'task', taskId: task })
    // Telegram, Home and the brief.
    expect(waitingRows(w.sqlite, '').map(({ what, id }) => [what, id])).toEqual([
      ['approval', cardId],
    ])
    expect(waits(w.sqlite)).toMatchObject([{ id: `approval:${cardId}`, count: 1 }])
    // Reports measures the wait of a card by the card.
    expect(waitingNow(w.sqlite)).toEqual([])
  })

  test.each(['cancelled', 'failed', 'interrupted', 'completed'] as const)(
    'its run ends (%s): the card is over, and no yes goes out after that',
    async (status) => {
      const [sent, confirms] = [w.sent().length, w.confirms().length]
      const end: RunEnd = { status, code: null, leftOutTurns: 0 }
      w.stop.abort()
      await finishRun(w.ingest, 'r', end)
      expect(w.asked().at(-1)).toMatchObject({ actionable: false, delivery: 'none' })
      expect(await w.answer('once', { ticked: [1, 2] })).toBe(false)
      await tick(40)
      expect([w.sent().length, w.confirms().length, w.gmail.trashed]).toEqual([sent, confirms, []])
      expect(waitingRows(w.sqlite, '').filter(({ what }) => what === 'approval')).toEqual([])
      expect(board(w).column).not.toBe('needs_you')
    },
  )

  test('it can’t be archived over an open card', () => {
    const archive = () =>
      w.db.tx((tx) => taskAction(tx, { taskId: task, action: 'archive' }, now(w)))
    expect(archive).toThrow()
    expect(w.asked().at(-1)).toMatchObject({ status: 'pending', actionable: true })
  })
})
