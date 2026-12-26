import { FIRST_PHONE_SETTINGS, taskNeedsPerson, type StreamEvent } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { getTask } from '../../src/domain/score-tasks/rows.ts'
import { createTask } from '../../src/domain/score-tasks/store.ts'
import { waitingRows } from '../../src/domain/what-waits.ts'
import { HttpError } from '../../src/errors.ts'
import type { DomainEventDraft } from '../../src/hub/ingest.ts'
import { noticeOf } from '../../src/phone/api/notices.ts'
import type { TaskWorld } from '../score/tasks-at-work-helpers.ts'
import { can, wordsTask } from '../score/words-helpers.ts'

// One wait rings once, on the phone and in Telegram, whatever is written on the task meanwhile; the next wait rings again. And what
// was done long ago doesn't ring because something about it changed.

const settings = { ...FIRST_PHONE_SETTINGS, waits: true, done: true, hideDetails: false }
const heard = (w: TaskWorld, drafts: readonly DomainEventDraft[], ts: string) =>
  drafts.flatMap((draft) => {
    if (draft.type !== 'task.upserted') return []
    const event = { ...draft, seq: 1, ts } as StreamEvent
    return noticeOf(w.db.sqlite, event, () => settings, Date.parse(ts)) ?? []
  })
const STEPS = [
  ...['comment', 'comment', 'edit', 'edit', 'answer', 'unblock', 'request_changes', 'reopen'],
  ...['start', 'block', 'request_review', 'restart', 'can', 'can not', 'finish', 'ask', 'ask'],
  ...['fail', 'partly'],
] as const
const met = { waits: 0, touched: 0, again: 0 }

test('one wait has one id, and a new one another, on the phone and in Telegram', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom(...STEPS), { minLength: 5, maxLength: 35, size: 'max' }),
      async (steps) => {
        const { w, id } = await wordsTask('block')
        const { sqlite } = w.db
        const now = () => {
          const task = getTask(sqlite, id, w.tick())!
          if (!taskNeedsPerson(task)) return null
          const [ring] = heard(w, [{ type: 'task.upserted', data: task }], w.tick())
          const [row] = waitingRows(sqlite, '').filter((one) => one.id === id)
          return { phone: ring!.id, telegram: row!.origin }
        }
        const waits = [now()!]
        let last = waits[0] ?? null
        try {
          for (const [n, step] of steps.entries()) {
            const lines = () => Number(sqlite.prepare("SELECT count(*) AS n FROM score_task_activity WHERE task_id = ? AND kind NOT IN ('comment', 'assigned')").get(id)!['n']) // prettier-ignore
            const before = lines()
            w.dispatch()
            try {
              if (step === 'edit') w.patch(id, { title: `Title ${n}` })
              else if (step === 'can' || step === 'can not') can(w, step === 'can')
              else if (['finish', 'ask', 'fail', 'partly'].includes(step)) {
                const turn = w.active()[0]
                if (turn) {
                  if (step === 'finish') w.say(turn, 'finish', 'Here.')
                  if (step === 'partly') w.say(turn, 'finish', 'Half.', { outcome: 'partly' })
                  if (step === 'ask') w.say(turn, 'block', 'Which?', { question: true })
                  w.end(turn, step === 'fail' ? 'failed' : 'completed')
                }
              } else w.act(id, step as 'comment', `Words ${n}`)
            } catch (error) {
              if (!(error instanceof HttpError)) throw error
            }
            await w.wake()
            const at = now()
            if (at && last && lines() === before) {
              // Nothing happened to the task but words.
              expect(at, step).toEqual(last)
              met.touched += Number(step === 'comment' || step === 'edit')
            } else if (at) {
              for (const old of waits) {
                expect(at.phone, step).not.toBe(old.phone)
                expect(at.telegram, step).not.toBe(old.telegram)
              }
              waits.push(at)
              met.again += 1
            }
            last = at
          }
          met.waits += waits.length
        } finally {
          await w.close()
        }
      },
    ),
    { numRuns: 150 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(50)
}, 120_000)

test('a task that was done a month ago is no news when it is opened or linked to; one done just now is', async () => {
  const { w, id } = await wordsTask('finish')
  const { sqlite } = w.db
  const done = w.task(id).completed_at!
  const at = (ms: number) => new Date(Date.parse(done) + ms).toISOString()
  const month = at(30 * 86_400_000)
  const linked = w.db.tx(
    (tx) =>
      createTask(
        tx,
        {
          ...{ title: 'Next', createdBy: 'you', origin: 'person', assignee: 'reviewer' },
          ...{ wanted: false, dependsOn: [id] },
        },
        month,
      ).drafts,
  )
  expect(linked.some(({ type, data }) => type === 'task.upserted' && data.id === id)).toBe(true)
  expect(heard(w, linked, month)).toEqual([])
  const { drafts } = w.act(id, 'opened')
  expect(heard(w, drafts, month)).toEqual([])
  // At the moment it was done, and again right after: the same notice, which a phone shows once.
  const [first] = heard(w, drafts, done)
  expect(first).toMatchObject({ kind: 'done', about: { what: 'task', id } })
  expect(heard(w, drafts, at(59_000)).map((one) => one.id)).toEqual([first!.id])
  expect(getTask(sqlite, id, w.tick())!.hermesStatus).toBe('done')
  await w.close()
})

test('work whose turn ended while Score was off is told when Score is back', async () => {
  const { w, id } = await wordsTask('finish')
  w.act(id, 'restart')
  await w.wake()
  const [turn] = w.dispatch()
  w.say(turn!, 'finish', 'Here it is again.')
  w.end(turn!)
  // Score is gone before it wrote that the task is done, and comes back an hour later.
  const hourAgo = new Date(Date.parse(w.tick()) - 3_600_000).toISOString()
  w.db.sqlite.prepare('UPDATE runs SET ended_at = ? WHERE id = ?').run(hourAgo, turn!.runId)
  const from = Number(w.db.sqlite.prepare('SELECT coalesce(max(seq), 0) AS n FROM events').get()!['n']) // prettier-ignore
  await w.restart()
  const rows = w.db.sqlite.prepare('SELECT ts, type, data FROM events WHERE seq > ?').all(from)
  const rung = rows.flatMap(
    (row) =>
    heard(w, [{ type: row['type'], data: JSON.parse(String(row['data'])) } as DomainEventDraft], String(row['ts'])), // prettier-ignore
  )
  expect(new Set(rung.filter(({ kind }) => kind === 'done').map((one) => one.id)).size).toBe(1)
  await w.close()
})
