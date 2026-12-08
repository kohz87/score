import fc from 'fast-check'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { applyCliTtft } from '../../src/domain/run-speed.ts'

// Fixed bug (3.10.0 review, 0151921d): a CLI's own time to first token was trusted even when it landed after the run
// ended or was not a usable number; Score's own measurement stays then.

const MIGRATIONS = fileURLToPath(new URL('../../migrations/', import.meta.url))
const T0 = Date.parse('2026-10-27T10:00:00.000Z')
const iso = (ms: number) => new Date(T0 + ms).toISOString()
let dir: string
let db: ScoreDb
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-ttft-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, MIGRATIONS)
})
afterAll(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

let counter = 0
function newRun(endMs: number | null, measuredMs: number): string {
  const id = `run-${counter++}`
  db.sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, status, started_at, ended_at, first_output_at, updated_at)
       VALUES (?, 'builder', 'score', 'completed', ?, ?, ?, ?)`,
    )
    .run(id, iso(0), endMs === null ? null : iso(endMs), iso(measuredMs), iso(0))
  return id
}
const firstOf = (id: string) =>
  (db.sqlite.prepare('SELECT first_output_at AS f FROM runs WHERE id = ?').get(id) as { f: string })
    .f

test('a CLI figure replaces the measurement only when it falls within the run', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1000, max: 60_000 }),
      fc.integer({ min: 0, max: 90_000 }),
      (endMs, ttft) => {
        const id = newRun(endMs, 7)
        applyCliTtft(db.sqlite, id, ttft)
        expect(firstOf(id)).toBe(ttft <= endMs ? iso(ttft) : iso(7))
      },
    ),
    { numRuns: 60 },
  )
})

test('a negative or non-finite figure changes nothing', () => {
  for (const bad of [-1, -0.5, Number.NaN, Infinity, -Infinity]) {
    const id = newRun(null, 7)
    applyCliTtft(db.sqlite, id, bad)
    expect(firstOf(id)).toBe(iso(7))
  }
})

test('the end given by the caller bounds the figure when the row has none yet', () => {
  const id = newRun(null, 7)
  applyCliTtft(db.sqlite, id, 5000, iso(1000))
  expect(firstOf(id)).toBe(iso(7))
  applyCliTtft(db.sqlite, id, 800, iso(1000))
  expect(firstOf(id)).toBe(iso(800))
})
