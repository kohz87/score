import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { getTask } from '../src/domain/score-tasks/rows.ts'
import { chainTo, insertRow, migrationDir, open } from './db-helpers.ts'

// 0159 on a database that already works with 0158: open cards, ticks, kept questions and tasks all stand there as before.

const AT = '2026-12-24T00:00:00.000Z'
const KEPT = ['approvals', 'approval_lists', 'approval_list_calls', 'answered_questions']

test('a database with approval lists takes the ends of tasks, and loses nothing', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, chainTo('approval_lists', 'with'))
  const tables = () =>
    sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => String(row['name']))
  expect(tables()).toEqual(expect.arrayContaining(KEPT))
  expect(tables()).not.toContain('task_openings')
  sqlite.exec('PRAGMA foreign_keys = OFF')
  insertRow(sqlite, 'approvals', {
    ...{ id: 'a1', origin: 'score-agent', stage: 'human', target_kind: 'score_tool', visible: 1 },
    ...{ phase: 'human_pending', status: 'pending', profile: 'builder', session_key: 'r' },
    ...{
      run_id: 'r',
      request_id: 'r:1:1',
      surface: 'run-sse',
      command: '{}',
      description: 'Use it',
    },
    ...{ choices: '["once","deny"]', pattern_keys: '[]', created_at: AT, updated_at: AT },
    ...{ command_digest: 'e'.repeat(64), expires_at: '2026-12-24T01:00:00.000Z', grant_text: '' },
    place: '{"kind":"docker","network":false,"folder":"/work"}',
  })
  insertRow(sqlite, 'approval_lists', {
    ...{ approval_id: 'a1', run_id: 'r', asks: 'score', server_id: 'gmail', server_label: 'Gmail' },
    ...{ tool_name: 'trash_thread', tool_digest: 'd'.repeat(64) },
  })
  for (const n of [1, 2])
    insertRow(sqlite, 'approval_list_calls', {
      ...{ approval_id: 'a1', n, request_id: `r:1:${n}`, digest: 'e'.repeat(64), args: '[]' },
      ...{ names: '[{"what":"Winter sale","who":"Shop","when":null}]', shown: '{}', listed: 1 },
    })
  insertRow(sqlite, 'task_projections', { id: 'st_1', detail: '{}', revision: 0 })
  insertRow(sqlite, 'score_tasks', {
    ...{ id: 'st_1', n: 1, title: 'Tidy up', body: '', status: 'running', assignee: 'builder' },
    ...{
      created_by: 'you',
      origin: 'person',
      wanted: 1,
      revision: 0,
      job_id: 'j',
      message_id: 'm',
    },
    ...{ created_at: AT, updated_at: AT },
  })
  const all = () => KEPT.map((table) => sqlite.prepare(`SELECT * FROM ${table}`).all())
  const before = all()
  expect(before[2]).toHaveLength(2)

  migrate(db, migrationDir)

  expect(all()).toEqual(before)
  expect(tables()).toContain('task_openings')
  expect(getTask(sqlite, 'st_1', AT)).toMatchObject({ hermesStatus: 'running', need: null })
  expect(sqlite.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
  // The rules of 0158 hold as they did: what a card shows can't be changed.
  expect(() => sqlite.exec("UPDATE approval_list_calls SET names = '[]'")).toThrow()
})
