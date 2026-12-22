import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { migrate, openDatabase } from '../../src/db/index.ts'
import { resolveInstallation } from '../../src/installation.ts'
import { FOREIGN_HOME_SENTENCE } from '../../src/installation-v2-home.ts'
import { readLook, writeLook } from '../../src/themes/look.ts'
import { migrationDir } from '../db-helpers.ts'
import { migrateAsScore3 } from '../score3-home-helpers.ts'

// RT.R2-1 review: without SCORE_HOME the launcher follows the installed service, which may be Score 3. The commands that
// write to a home's database refuse it as a start does. They are run as the launcher runs them, without the launcher.

const script = (name: string) =>
  fileURLToPath(new URL(`../../../../scripts/${name}`, import.meta.url))
const LOOK = [script('look.mjs'), 'reset']
const RESET = [script('installation.mjs'), 'reset-history', '--yes']
const CONFIRM_COPY = [script('installation.mjs'), 'confirm-copy']
const DARK = { activeTheme: 'harbour', mode: 'dark' } as const

let root: string
let home: string
let journalDir: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'score-v2-commands-'))
  home = join(root, 'home')
  journalDir = join(root, 'journal')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const run = (args: string[], of = home, extra: Record<string, string> = {}) =>
  spawnSync(process.execPath, args, {
    env: {
      PATH: process.env.PATH!,
      HOME: root,
      XDG_STATE_HOME: join(root, 'state'),
      SCORE_HOME: of,
      SCORE_JOURNAL_DIR: journalDir,
      ...extra,
    },
    encoding: 'utf8',
  })
/** Every file with its hash, but for the two side files SQLite makes also when it only reads. */
const contents = (of: string) =>
  existsSync(of)
    ? readdirSync(of, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && !/^score\.db-(?:wal|shm)$/.test(entry.name))
        .map((entry) => join(entry.parentPath, entry.name))
        .sort()
        .map((path) => [path, createHash('sha256').update(readFileSync(path)).digest('hex')])
    : null
function withDatabase<T>(
  of: string,
  use: (sqlite: ReturnType<typeof openDatabase>['sqlite']) => T,
): T {
  const db = openDatabase(join(of, 'score.db'))
  try {
    return use(db.sqlite)
  } finally {
    db.close()
  }
}
const lookOf = (of = home) => withDatabase(of, readLook)
const intentOf = (of = home) =>
  withDatabase(of, (sqlite) => sqlite.prepare('SELECT state FROM command_intents').get())
function homeOfScore3(): void {
  migrateAsScore3(home)
  withDatabase(home, (sqlite) => {
    writeLook(sqlite, DARK)
    sqlite.exec(
      `INSERT INTO command_intents (id, kind, idempotency_key, payload, state, created_at, updated_at)
       VALUES ('i1', 'start_run', 't1', '{}', 'pending', 'x', 'x')`,
    )
  })
}

test.each([
  ['look reset', LOOK],
  ['installation reset-history', RESET],
])('%s leaves a home of Score 3 and its journal folder untouched', (_, command) => {
  homeOfScore3()
  // Known to the registry or not: the refusal comes before anything is written there.
  for (const known of [false, true]) {
    if (known) expect(resolveInstallation({ journalDir, home })).toMatchObject({ ok: true })
    const before = [contents(home), contents(journalDir)]
    const refused = run(command)
    expect(refused.stderr).toContain(FOREIGN_HOME_SENTENCE)
    expect(refused.status).toBe(1)
    expect([contents(home), contents(journalDir)]).toEqual(before)
  }
  expect(lookOf()).toEqual(DARK)
  expect(intentOf()).toEqual({ state: 'pending' })
})

test('both work on a home of Score 3 whose path was accepted, as a start does', () => {
  homeOfScore3()
  expect(resolveInstallation({ journalDir, home })).toMatchObject({ ok: true })
  const accepted = { SCORE_V2_ACCEPT_HOME: home }
  expect(run(LOOK, home, accepted)).toMatchObject({ status: 0, stderr: '' })
  expect(lookOf()).toEqual({ activeTheme: 'score', mode: 'system' })
  expect(run(RESET, home, accepted)).toMatchObject({ status: 0, stderr: '' })
  expect(intentOf()).toEqual({ state: 'failed' })
})

test('the order of the move works: confirm the copy, migrate it, reset its history', () => {
  homeOfScore3()
  expect(resolveInstallation({ journalDir, home })).toMatchObject({ ok: true })
  const copy = join(root, 'copy')
  cpSync(home, copy, { recursive: true })
  // Saying whose copy it is stays possible for a home of Score 3.
  expect(run(CONFIRM_COPY, copy)).toMatchObject({ status: 0, stderr: '' })
  expect(run(RESET, copy).stderr).toContain(FOREIGN_HOME_SENTENCE)
  const db = openDatabase(join(copy, 'score.db'))
  migrate(db, migrationDir)
  db.close()
  expect(run(RESET, copy)).toMatchObject({ status: 0, stderr: '' })
  expect(run(LOOK, copy)).toMatchObject({ status: 0, stderr: '' })
  expect(intentOf(copy)).toEqual({ state: 'failed' })
  expect(lookOf(copy)).toEqual({ activeTheme: 'score', mode: 'system' })
  expect([intentOf(), lookOf()]).toEqual([{ state: 'pending' }, DARK])
})
