import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate, openDatabase } from '../src/db/index.ts'
import { migrationDir } from './db-helpers.ts'

/** The last migration Score 3 has. */
export const LAST_V3 = 113
export const migrationFiles = readdirSync(migrationDir)
  .filter((name) => name.endsWith('.sql'))
  .sort()

/** Gives the home the database Score 3 leaves in it. */
export function migrateAsScore3(home: string): void {
  const old = mkdtempSync(join(tmpdir(), 'score-migrations-v3-'))
  mkdirSync(home, { recursive: true })
  try {
    for (const name of migrationFiles.slice(0, LAST_V3))
      cpSync(join(migrationDir, name), join(old, name))
    const db = openDatabase(join(home, 'score.db'))
    migrate(db, old)
    db.close()
  } finally {
    rmSync(old, { recursive: true, force: true })
  }
}
