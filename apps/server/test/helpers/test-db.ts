import { copyFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrate, openDatabase } from '../../src/db/index.ts'
import { createIngest } from '../../src/hub/ingest.ts'

let template: string | undefined
/** An empty database with every migration, made once for each test file. */
function migrated(): string {
  if (template) return template
  const file = join(mkdtempSync(join(tmpdir(), 'score-test-db-')), 'score.db')
  const db = openDatabase(file)
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  // Closing writes everything into the one file.
  db.close()
  return (template = file)
}

/** A home with a migrated database and its ingest. */
export function setup() {
  const home = mkdtempSync(join(tmpdir(), 'score-test-home-'))
  copyFileSync(migrated(), join(home, 'score.db'))
  const db = openDatabase(join(home, 'score.db'))
  return { home, db, ingest: createIngest(db) }
}
