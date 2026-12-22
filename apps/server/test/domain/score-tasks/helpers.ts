import type { DatabaseSync } from 'node:sqlite'
import type { TaskDetail } from '@score/contract'
import type { ScoreDb } from '../../../src/db/index.ts'
import { taskAction, type TaskActionName } from '../../../src/domain/score-tasks/actions.ts'
import { getTask } from '../../../src/domain/score-tasks/rows.ts'
import { createTask, type NewTask } from '../../../src/domain/score-tasks/store.ts'
import type { EnginePort } from '../../../src/engines/registry.ts'
import { HttpError } from '../../../src/errors.ts'
import type { Ingest } from '../../../src/hub/ingest.ts'

export const T0 = Date.parse('2026-12-23T08:00:00.000Z')
export const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString()

export const person: Omit<NewTask, 'title'> = {
  createdBy: 'you',
  origin: 'person',
  assignee: 'builder',
  wanted: false,
}
/** A new task in a transaction of its own. */
export function make(db: ScoreDb, change: Partial<NewTask> = {}, now = at(0)): TaskDetail {
  return db.tx((sqlite) => createTask(sqlite, { title: 'Task', ...person, ...change }, now).task)
}

const WORK_TABLES = [
  'score_task_activity',
  'score_task_links',
  'score_tasks',
  'task_projections',
  'command_intents',
]
export function wipe(sqlite: DatabaseSync, more: string[] = []): void {
  for (const table of [...WORK_TABLES, ...more]) sqlite.exec(`DELETE FROM ${table}`)
}

export function statusOf(sqlite: DatabaseSync, id: string): string {
  return (
    sqlite.prepare('SELECT status FROM score_tasks WHERE id = ?').get(id) as { status: string }
  ).status
}

/** The two port members the pauses use, answered from Score's store as the composite port will (RT.R5-6). */
export function scorePort(db: ScoreDb, ingest: Ingest, now: () => string): EnginePort {
  let n = 0
  return {
    getTask: async (id: string) => {
      const task = db.read((sqlite) => getTask(sqlite, id, now()))
      if (!task) throw new HttpError(404, 'not_found', 'Couldn’t find that task.')
      return task
    },
    taskAction: async (req: { taskId: string; action: TaskActionName; text?: string }) => {
      let status = ''
      await ingest.submit({
        source: 'score-tasks',
        identity: `action:${n++}`,
        apply({ sqlite }) {
          const { answer, drafts } = taskAction(sqlite, req, now())
          status = answer.hermesStatus
          return drafts
        },
      })
      return { hermesStatus: status }
    },
  } as unknown as EnginePort
}
