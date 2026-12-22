import { expect, test } from 'vitest'
import { join } from 'node:path'
import { migrate, openDatabase } from '../src/db/index.ts'
import { chainTo, connections, dir, insertRow, migrationDir } from './db-helpers.ts'
import { NOW } from './engines/engines-helpers.ts'

// Migration 0127: which runs had their end stored already.

const LATER = '2026-12-24T00:00:00.000Z'

test('a run whose end was stored keeps that, one that still runs or waits stays open', () => {
  const db = openDatabase(join(dir, 'old', 'score.db'))
  connections.push(db)
  const { sqlite } = db
  migrate(db, chainTo('fire_settled_at', 'before'))
  sqlite.exec('PRAGMA foreign_keys = OFF')
  const base = { repeating_id: 'rj_1', job_id: 'j', by_hand: 0 }
  const fires = {
    // Its message has the time of the start; the end changed only the time of the note.
    '2026-12-01T09:00:00.000Z': { outcome: 'started', message_id: 'ended', noted_at: LATER },
    '2026-12-02T09:00:00.000Z': { outcome: 'started', message_id: 'runs', noted_at: NOW },
    '2026-12-03T09:00:00.000Z': { outcome: 'waiting', job_id: null, noted_at: NOW },
    '2026-12-04T09:00:00.000Z': { outcome: 'failed', reason: 'No.', noted_at: NOW },
  }
  for (const [due_at, fire] of Object.entries(fires))
    insertRow(sqlite, 'score_fires', { ...base, due_at, ...fire })
  for (const id of ['ended', 'runs'])
    insertRow(sqlite, 'messages', {
      ...{
        id,
        room_id: 'team',
        author_kind: 'you',
        to: '[]',
        parts: '[]',
        refs: '[]',
        streaming: 0,
        updated_at: NOW,
        created_at: NOW,
      },
    })
  migrate(db, migrationDir)
  expect(
    sqlite
      .prepare('SELECT settled_at FROM score_fires ORDER BY due_at')
      .all()
      .map((row) => row['settled_at']),
  ).toEqual([LATER, null, null, null])
})
