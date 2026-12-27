import { AppReportSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { failed } from '../../src/domain/looking/facts.ts'
import { moveTask } from '../../src/domain/score-tasks/store.ts'
import { lineFrom, wrongSince } from '../../src/phone/api/report-view.ts'
import { registerKnownSecret } from '../../src/redact.ts'
import { insertRow } from '../db-helpers.ts'
import { taskWorld, type TaskWorld } from '../score/tasks-at-work-helpers.ts'

// "Went wrong" on a phone (decision 235): the same list that the morning's brief has, with the reason, and a way only to what this
// phone may see.

const at = (w: TaskWorld) => w.tick().slice(0, 10)
function fail(w: TaskWorld, title: string, text: string): string {
  const { id } = w.create({ title, assignee: 'builder' })
  w.db.tx((sqlite) => {
    // At work, without the turn that does it.
    sqlite.prepare("UPDATE score_tasks SET status = 'running', wanted = 1, job_id = 'j', message_id = 'm' WHERE id = ?").run(id) // prettier-ignore
    moveTask(sqlite, id, 'fail', w.tick(), { text, need: 'failed' })
  })
  return id
}
/** A repeating job that failed in this chat. */
function job(w: TaskWorld, id: string, roomId: string, times = 1) {
  const now = w.tick()
  w.db.sqlite.exec('PRAGMA foreign_keys = OFF')
  insertRow(w.db.sqlite, 'score_repeating', {
    ...{ id, agent_id: 'builder', title: `Job ${id}`, prompt: 'p', schedule: '0 9 * * *' },
    ...{
      timezone: 'UTC',
      room_id: roomId,
      enabled: 0,
      anchor_at: now,
      created_at: now,
      updated_at: now,
    },
  })
  for (let n = 0; n < times; n++)
    insertRow(w.db.sqlite, 'score_fires', {
      ...{ repeating_id: id, due_at: w.tick(), outcome: 'failed', job_id: `job-${n}` },
      ...{ reason: `Reason ${n}`, noted_at: w.tick() },
    })
}

test('each leads to its task or chat, or is only its line', () => {
  const w = taskWorld()
  const { sqlite } = w.db
  const day = at(w)
  const task = fail(w, 'Icons for the queue page', 'Stopped at the time limit\nand more of it')
  job(w, 'rj_open', 'other', 3)
  job(w, 'rj_hidden', 'board:drawing')
  job(w, 'rj_gone', 'a-chat-that-is-gone')
  const { items, more } = wrongSince(sqlite, day, 'UTC')
  expect(more).toBe(0)
  const by = Object.fromEntries(items.map((one) => [one.id, one]))
  expect(by[task]).toMatchObject({ taskId: task, chatId: null, why: 'Stopped at the time limit', agentId: 'builder', count: 1 }) // prettier-ignore
  expect(by['fire:rj_open']).toMatchObject({ taskId: null, chatId: 'other', topicId: 'job-2', count: 3, why: 'Reason 2' }) // prettier-ignore
  for (const id of ['fire:rj_hidden', 'fire:rj_gone'])
    expect(by[id]).toMatchObject({ taskId: null, chatId: null, topicId: null, why: 'Reason 0' })
  // The newest first, and the same ones as in the brief.
  expect(items.map((one) => one.at)).toEqual(
    items
      .map((one) => one.at)
      .sort()
      .reverse(),
  )
  const brief = failed(sqlite, '2000-01-01T00:00:00.000Z').map(({ id }) => id)
  expect(items.map(({ id }) => id).sort()).toEqual(brief.sort())
  // Put right: it isn't wrong any more.
  w.db.tx((tx) => moveTask(tx, task, 'complete', w.tick()))
  expect(wrongSince(sqlite, day, 'UTC').items.some(({ id }) => id === task)).toBe(false)
})

test('ten at most, and how many more there are on the web', () => {
  const w = taskWorld()
  const day = at(w)
  for (let n = 0; n < 13; n++) fail(w, `Task ${n}`, 'It broke')
  const { items, more } = wrongSince(w.db.sqlite, day, 'UTC')
  expect([items.length, more]).toEqual([10, 3])
  expect(items[0]!.title).toBe('Task 12')
})

test('a reason is one short line, and no key is in it', () => {
  registerKnownSecret('made-up-secret-value-123')
  expect(lineFrom('It said made-up-secret-value-123 no')).not.toContain('made-up-secret')
  const line = AppReportSchema.shape.wrong.shape.items.element.shape.title
  for (const text of ['a'.repeat(5000), 'one\rtwo\r\nthree', '😀'.repeat(400), ' ', '\n\nx'])
    expect(line.safeParse(lineFrom(text)).success, text.slice(0, 20)).toBe(true)
})
