import { taskNeedsPerson, TASK_NEEDS } from '@score/contract'
import { expect, test } from 'vitest'
import { waitingNow } from '../../src/domain/score-tasks/finished.ts'
import { ASKS_START, NEEDS_PERSON } from '../../src/domain/score-tasks/needs.ts'
import { listTasks, project } from '../../src/domain/score-tasks/rows.ts'
import { waitingRows } from '../../src/domain/what-waits.ts'
import { taskWorld } from './tasks-at-work-helpers.ts'

// RT.U5-6: board, bell, Home, brief, Reports and Telegram say the same of what waits for the person: tried for every state that the
// table takes, of whichever sense.

const STATES = ['todo', 'ready', 'scheduled', 'running', 'review', 'blocked', 'done', 'archived']
const NEEDS = [null, ...TASK_NEEDS.filter((kind) => !['start', 'check', 'late'].includes(kind))]

test('every place counts the same tasks, in every state a task can have', async () => {
  const w = taskWorld()
  const { sqlite } = w.db
  const { id } = w.create({ wanted: false })
  const at = w.tick()
  const put = sqlite.prepare(
    `UPDATE score_tasks SET status = ?, asks_start = ?, need = ?, asks_giver = ?, waits = ?, late_at = ?,
       completed_at = iif(?1 = 'done', ?7, NULL), wanted = iif(?2 IS NULL, wanted, 0) WHERE id = ?8`,
  )
  const seen = { waits: 0, rests: 0 }
  for (const status of STATES)
    for (const asks of [null, ...ASKS_START])
      for (const need of NEEDS)
        for (const giver of [0, 1])
          for (const waits of [0, 1])
            for (const late of [null, at]) {
              try {
                put.run(status, asks, need, giver, waits, late, at, id)
                w.db.tx((tx) => project(tx, id, at))
              } catch (error) {
                // The table itself refuses this one.
                if (!/constraint/i.test(String(error))) throw error
                continue
              }
              const what = JSON.stringify({ status, asks, need, giver, waits, late })
              const board = listTasks(sqlite, {}, at).find((task) => task.id === id)
              const says = board !== undefined && taskNeedsPerson(board)
              seen[says ? 'waits' : 'rests'] += 1
              const bySql = sqlite.prepare(`SELECT 1 FROM score_tasks WHERE ${NEEDS_PERSON}`).get()
              const told = waitingRows(sqlite, '').filter((row) => row.id === id && row.what !== 'done') // prettier-ignore
              const inReports = waitingNow(sqlite).filter((row) => row.id === id)
              expect(bySql !== undefined, what).toBe(says)
              expect(told.length, what).toBe(Number(says))
              expect(inReports.length, what).toBe(Number(says))
              expect(listTasks(sqlite, { needsYou: true }, at).length, what).toBe(Number(says))
            }
  expect(Math.min(seen.waits, seen.rests)).toBeGreaterThan(50)
  await w.close()
})
