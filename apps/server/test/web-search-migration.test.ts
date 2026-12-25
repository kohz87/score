import { cpSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { dir, migrationDir, open } from './db-helpers.ts'

// Migration 0146 builds `model_calls` again, with web searches in it. Old rows and totals stay as they were.

test('calls of an older database are kept, and only a search that went well has a number of searches', () => {
  const old = join(dir, 'before-searches')
  mkdirSync(old)
  for (const name of readdirSync(migrationDir))
    if (name.endsWith('.sql') && name < '0146') cpSync(join(migrationDir, name), join(old, name))
  const db = open()
  const { sqlite } = db
  migrate(db, old)
  const add = (n: number, purpose: string, outcome: string) =>
    sqlite
      .prepare(
        `INSERT INTO model_calls (run_id, n, purpose, provider_id, model, outcome, cost_usd, cost_kind, started_at)
         VALUES ('r-1', ?2, ?3, 'p', 'm', ?1, IIF(?1 = 'ok', 0.5, NULL), IIF(?1 = 'ok', 'reported', 'unknown'), '2026-12-24')`,
      )
      .run(outcome, n, purpose)
  add(1, 'turn', 'ok')
  add(2, 'compact', 'failed')
  const before = sqlite.prepare('SELECT * FROM model_calls ORDER BY n').all()
  const names = () =>
    sqlite
      .prepare("SELECT type, name FROM sqlite_schema WHERE tbl_name = 'model_calls' ORDER BY name")
      .all()
  // 0155 counts the calls of a day's limit, with an index of its own.
  const parts = [...names(), { type: 'index', name: 'model_calls_limit_day' }]

  migrate(db, migrationDir)

  expect(sqlite.prepare('SELECT * FROM model_calls ORDER BY n').all()).toEqual(
    before.map((row) => ({
      ...row,
      searches: null,
      service: null,
      most_usd: null,
      limit_day: null,
    })),
  )
  expect(names()).toEqual(parts)
  expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  add(3, 'search', 'started')
  expect(() => add(4, 'search', 'ok')).toThrow(/CHECK/)
  expect(() => sqlite.exec('UPDATE model_calls SET searches = 1 WHERE n = 1')).toThrow(/CHECK/)
  sqlite.exec("UPDATE model_calls SET outcome = 'ok', searches = 2 WHERE n = 3")
  sqlite.exec('DELETE FROM model_calls WHERE n = 3')
})
