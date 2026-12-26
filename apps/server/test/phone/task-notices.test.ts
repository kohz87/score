import { FIRST_PHONE_SETTINGS, taskNeedsPerson, type StreamEvent } from '@score/contract'
import { expect, test } from 'vitest'
import { getTask, project } from '../../src/domain/score-tasks/rows.ts'
import { waitingRows } from '../../src/domain/what-waits.ts'
import { noticeOf } from '../../src/phone/api/notices.ts'
import { taskWorld } from '../score/tasks-at-work-helpers.ts'

// Which change of a task rings on the phone (decisions 230 and 232): the same ones that Telegram tells of, and none twice.

const settings = { ...FIRST_PHONE_SETTINGS, waits: true, done: true, hideDetails: false }

test('a phone rings for every task that comes to need the person, in the words of Telegram, and for no other', async () => {
  const w = taskWorld()
  const { sqlite } = w.db
  const { id } = w.create({ wanted: false, title: 'Compare the plans' })
  const put = (status: string, asks: string | null, need: string | null, giver = 0) =>
    w.db.tx((tx) => {
      const now = w.tick()
      tx.prepare("UPDATE score_tasks SET status = ?, asks_start = ?, need = ?, asks_giver = ?, updated_at = ?, completed_at = iif(?1 = 'done', ?5, NULL), wanted = 0 WHERE id = ?").run(status, asks, need, giver, now, id) // prettier-ignore
      // As the moves themselves do.
      if (need !== null)
        tx.prepare("INSERT INTO score_task_activity (task_id, n, at, author, kind, text) SELECT ?1, max(n) + 1, ?2, 'score', 'fail', '' FROM score_task_activity WHERE task_id = ?1").run(id, now) // prettier-ignore
      project(tx, id, now)
    })
  const event = (): StreamEvent => ({ seq: 1, ts: w.tick(), type: 'task.upserted', data: getTask(sqlite, id, w.tick())! }) // prettier-ignore
  const ring = (of = event()) => noticeOf(sqlite, of, () => settings, Date.parse(w.tick()))

  const titles: Record<string, RegExp> = {
    'todo outside': /^A task for .+ waits for your Start$/,
    'blocked  question': /^A task of .+ waits for you$/,
    'blocked  problem': /^A task of .+ waits for you$/,
    'review  check': /^.+ has a result for you to look at$/,
  }
  for (const [state, title] of Object.entries(titles)) {
    const [status, asks, need] = state.split(' ') as [string, string, string?]
    put(status, asks || null, need ?? null)
    const [row] = waitingRows(sqlite, '').filter((one) => one.id === id)
    expect(row, state).toMatchObject({ quiet: 0 })
    expect(ring(), state).toMatchObject({ kind: 'waits', title: expect.stringMatching(title), text: 'Compare the plans', about: { what: 'task', id } }) // prettier-ignore
  }

  // Its text changes while it waits for its Start: that rang already. Another question rings anew.
  put('todo', 'outside', null)
  const first = ring()!.id
  put('todo', 'outside', null)
  expect(ring()!.id).toBe(first)
  put('blocked', null, 'question')
  const asked = event()
  const one = ring()!.id
  put('blocked', null, 'question')
  expect(ring()!.id).not.toBe(one)
  // It is another thing by now: a phone that comes back hears only of what is so.
  put('blocked', null, 'failed')
  expect(ring(asked)).toBeNull()

  // Finished before the update that brought the endings: it waits, and nothing rings for it.
  put('review', null, null)
  expect(taskNeedsPerson(getTask(sqlite, id, w.tick())!)).toBe(true)
  expect(ring()).toBeNull()
  put('todo', null, null)
  expect(ring()).toBeNull()
  // Its question is with the agent that gave it.
  put('blocked', null, 'question', 1)
  expect(ring()).toBeNull()
  put('done', null, null)
  expect(ring()).toMatchObject({ kind: 'done' })
  await w.close()
})
