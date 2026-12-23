import type { TaskDetail } from '@score/contract'
import fc from 'fast-check'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, test } from 'vitest'
import {
  approvalTaskUpdates,
  hermesTaskUpdate,
  projectedTasks,
  projectTask,
} from '../../src/domain/tasks.ts'
import { removeRepeating } from '../../src/domain/repeating/store.ts'
import { hermesJob as listedJob, hermesTask as listedTask, ownWorld } from '../engines/own-work-helpers.ts' // prettier-ignore
import { openMigrated } from '../orchestration/harness-db.ts'
import { goBack, hermesJob, hermesTask, moveOver } from './copied-work-helpers.ts'

// RT.R7-7: a job or a task whose copy stands in Score is in no list beside it, and no open board hears of it.

const dir = mkdtempSync(join(tmpdir(), 'score-once-'))
const db = openMigrated(dir)
const world = ownWorld(db)
afterAll(async () => {
  await world.ingest.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const twice = (titles: string[]) => titles.filter((title, at) => titles.indexOf(title) !== at)
const team = fc.record({
  // Whether each of them is ticked in the move.
  tasks: fc.array(fc.boolean(), { maxLength: 6 }),
  jobs: fc.array(fc.boolean(), { maxLength: 6 }),
  removed: fc.nat(5),
})
let turn = 0

test('no job and no task is listed twice while the agent is on Score, and all are there again after it went back', async () => {
  await fc.assert(
    fc.asyncProperty(team, async ({ tasks, jobs, removed }) => {
      const now = (n: number) => new Date(Date.UTC(2026, 11, 23, 9, turn, n)).toISOString()
      const name = (kind: string, at: number) => `${kind}${++turn}x${at}`
      const board: TaskDetail[] = tasks.map((_, at) => listedTask(name('t', at), 'builder'))
      const routines = jobs.map((_, at) => listedJob(`builder:${name('j', at)}`))
      Object.assign(world.hermes, { tasks: board, jobs: routines })
      db.tx((sqlite) => {
        sqlite.exec(
          'DELETE FROM task_projections; DELETE FROM command_intents; DELETE FROM hermes_copies; DELETE FROM score_repeating',
        )
        for (const task of board) projectTask(sqlite, task, 1, 'made-up')
      })
      const taken = moveOver(db, now(1), {
        tasks: board
          .filter((_, at) => tasks[at])
          .map(({ id, title }) => hermesTask({ board: 'default', id, title })),
        jobs: routines
          .filter((_, at) => jobs[at])
          .map(({ id, title }) => hermesJob({ id: id.split(':')[1]!, name: title })),
      })
      // A copy that the person removed hides nothing.
      const gone = taken.jobs[removed]
      if (gone !== undefined) db.tx((sqlite) => removeRepeating(sqlite, gone, now(2)))

      const here = new Set(board.map(({ title }) => title))
      const listed = (await world.port.listTasks()).map(({ title }) => title)
      expect(twice(listed)).toEqual([])
      expect(new Set(listed.filter((title) => here.has(title)))).toEqual(here)

      const stored = projectedTasks(db.sqlite).filter(({ title }) => here.has(title))
      expect(stored.map(({ title }) => title).sort()).toEqual([...here].sort())
      const originals = board.filter((_, at) => !tasks[at]).map(({ id }) => id)
      expect(stored.map(({ id }) => id).filter((id) => !id.startsWith('st_'))).toEqual(
        originals.sort(),
      )
      for (const [at, task] of board.entries()) {
        const heard = hermesTaskUpdate(db.sqlite, task)
        expect(heard).toHaveLength(tasks[at] ? 0 : 1)
        const asked = [
          {
            type: 'approval.requested' as const,
            data: { refs: [{ kind: 'task', taskId: task.id }] } as never,
          },
        ]
        expect(approvalTaskUpdates(db.sqlite, asked, Date.now())).toHaveLength(tasks[at] ? 0 : 1)
      }

      goBack(db, now(3))
      const after = projectedTasks(db.sqlite).map(({ id }) => id)
      for (const { id } of board) expect(after).toContain(id)
      const again = (await world.port.listRoutines('builder')).map(({ id }) => id)
      for (const { id } of routines) expect(again).toContain(id)
    }),
    { numRuns: 60 },
  )
})
