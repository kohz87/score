import { cpSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { dir, migrationDir, open } from './db-helpers.ts'

// Migration 0148 builds `model_calls` again, with search services in it. Old rows stay as they were.

test('calls of an older database are kept, and what a service’s row may say is what is true of it', () => {
  const old = join(dir, 'before-services')
  mkdirSync(old)
  for (const name of readdirSync(migrationDir))
    if (name.endsWith('.sql') && name < '0148') cpSync(join(migrationDir, name), join(old, name))
  const db = open()
  const { sqlite } = db
  migrate(db, old)
  sqlite.exec(`INSERT INTO model_calls
    (run_id, n, purpose, provider_id, model, outcome, cost_usd, cost_kind, searches, started_at) VALUES
    ('r-1', 1, 'turn', 'p', 'm', 'ok', 0.5, 'reported', NULL, '2026-12-24'),
    ('r-1', 2, 'search', 'p', 'm', 'ok', 0.01, 'reported', 2, '2026-12-24'),
    ('r-1', 3, 'search', 'p', 'm', 'failed', NULL, 'unknown', NULL, '2026-12-24')`)
  const before = sqlite.prepare('SELECT * FROM model_calls ORDER BY n').all()
  const names = () =>
    sqlite
      .prepare("SELECT type, name FROM sqlite_schema WHERE tbl_name = 'model_calls' ORDER BY name")
      .all()
  // 0155 counts the calls of a day's limit, with an index of its own.
  const parts = [...names(), { type: 'index', name: 'model_calls_limit_day' }]

  migrate(db, migrationDir)

  expect(sqlite.prepare('SELECT * FROM model_calls ORDER BY n').all()).toEqual(
    before.map((row) => ({ ...row, service: null, most_usd: null, limit_day: null })),
  )
  expect(names()).toEqual(parts)
  expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])

  const row = {
    ...{ purpose: 'search', provider_id: null, model: null, service: 'tavily', outcome: 'ok' },
    ...{ cost_usd: 0.008, cost_kind: 'estimated', searches: 1, input_tokens: null },
  }
  const add = (over: Partial<Record<keyof typeof row, unknown>>) => {
    const values = { ...row, ...over }
    sqlite
      .prepare(
        `INSERT INTO model_calls (run_id, n, started_at, ${Object.keys(values).join(', ')})
         VALUES ('r-2', (SELECT COUNT(*) + 1 FROM model_calls WHERE run_id = 'r-2'), '2026-12-24', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(...(Object.values(values) as (string | number | null)[]))
  }
  const failed = { outcome: 'failed', searches: null }
  const open_ = { outcome: 'started', searches: null }
  const free = { service: 'searxng', cost_usd: 0 }
  const unknown = { cost_usd: null, cost_kind: 'unknown' }
  for (const good of [{}, unknown, free, { ...free, ...failed }, { ...free, ...open_ }]) add(good)
  for (const bad of [
    { model: 'm' },
    { provider_id: 'p' },
    { service: null },
    { service: 'brave' },
    { purpose: 'turn', searches: null },
    { input_tokens: 5 },
    // Only the free one can say what a failed call cost.
    failed,
    { ...free, cost_usd: 0.1 },
    { ...free, ...unknown },
    // A model's price still needs the list it is from.
    { service: null, provider_id: 'p', model: 'm' },
  ])
    expect(() => add(bad), JSON.stringify(bad)).toThrow(/CHECK/)

  const keep = (id: string, key: string | null, address: string | null) =>
    sqlite
      .prepare(
        'INSERT INTO search_services (id, key_sealed, address, updated_at) VALUES (?, ?, ?, ?)',
      )
      .run(id, key, address, 'now')
  expect(() => keep('tavily', null, null)).toThrow(/CHECK/)
  expect(() => keep('searxng', 'v1.key', 'http://a')).toThrow(/CHECK/)
  keep('tavily', 'v1.key', null)
  keep('searxng', null, 'http://a')
})
