import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect } from 'vitest'
import { openDatabase, type ScoreDb } from '../src/db/index.ts'

const realMigrations = fileURLToPath(new URL('../migrations/', import.meta.url))
export const migrationDir = withoutGap(realMigrations)
export let dir: string
export const connections: (ScoreDb | DatabaseSync)[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-test-'))
})

afterEach(() => {
  for (const connection of connections.splice(0)) connection.close()
  rmSync(dir, { recursive: true, force: true })
  // A property test leaves a database for each of its runs, up to 400: closing one writes it to the disk, and a slow
  // computer needs more than the usual 10 seconds for all of them.
}, 60_000)

export function open(): ScoreDb {
  const db = openDatabase(join(dir, 'home', 'score.db'))
  connections.push(db)
  return db
}

export function copyMigrations(): string {
  const copy = join(dir, 'migrations')
  mkdirSync(copy)
  cpSync(join(migrationDir, '0001_infra.sql'), join(copy, '0001_infra.sql'))
  return copy
}

/**
 * The real migrations, with an empty stand-in for number 0135 while the branch of Code (RT.U4) that owns it isn't merged: numbers
 * without a gap are asked for. With the real 0135 there this gives the folder itself, and can go.
 */
function withoutGap(real: string): string {
  if (readdirSync(real).some((file) => file.startsWith('0135_'))) return real
  const copy = mkdtempSync(join(tmpdir(), 'score-migrations-'))
  cpSync(real, copy, { recursive: true })
  writeFileSync(join(copy, '0135_stand_in.sql'), '-- Belongs to Code (RT.U4).\nSELECT 1;\n')
  process.once('exit', () => rmSync(copy, { recursive: true, force: true }))
  return copy
}

export function insertEvent(sqlite: DatabaseSync, type: string): void {
  sqlite
    .prepare('INSERT INTO events (ts, type, data) VALUES (?, ?, ?)')
    .run(new Date().toISOString(), type, '{}')
}

/** The file of a migration, by its name without the number: numbers move when two branches meet. */
export function migrationFile(name: string): string {
  const found = readdirSync(migrationDir).filter(
    (file) => file.replace(/^\d{4}_/, '') === `${name}.sql`,
  )
  expect(found, name).toHaveLength(1)
  return found[0]!
}

/** A folder with the real migrations up to the named one, or only those before it. */
export function chainTo(name: string, include: 'with' | 'before'): string {
  const last = migrationFile(name)
  const copy = mkdtempSync(join(dir, 'chain-'))
  for (const file of readdirSync(migrationDir))
    if (file < last || (include === 'with' && file === last))
      cpSync(join(migrationDir, file), join(copy, file))
  return copy
}

export type Row = Record<string, string | number | null>

export function insertRow(sqlite: DatabaseSync, table: string, row: Row): void {
  const names = Object.keys(row)
  sqlite
    .prepare(
      `INSERT INTO ${table} (${names.map((name) => `"${name}"`).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
    )
    .run(...Object.values(row))
}

/** Whether the database takes the row; it is not kept. A refusal must be a rule's, not a mistake of the test. */
export function takesRow(sqlite: DatabaseSync, table: string, row: Row): boolean {
  sqlite.exec('SAVEPOINT try')
  try {
    insertRow(sqlite, table, row)
    return true
  } catch (error) {
    expect(String(error)).toMatch(/constraint failed/)
    return false
  } finally {
    sqlite.exec('ROLLBACK TO try; RELEASE try')
  }
}
