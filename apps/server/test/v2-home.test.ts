import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { openDatabase, type ScoreDb } from '../src/db/index.ts'
import {
  confirmCopy,
  confirmMove,
  readHomeInstallation,
  resolveInstallation,
} from '../src/installation.ts'
import {
  FOREIGN_HOME_SENTENCE,
  homeKind,
  readHomeKind,
  V2_HOME_FILE,
  writeV2Marker,
  type HomeKind,
} from '../src/installation-v2-home.ts'
import { initializeScoreState } from '../src/start-server-state.ts'
import { LAST_V3, migrateAsScore3, migrationFiles as files } from './score3-home-helpers.ts'

// RT.R2-1 (RT-runtime.md 11.1, 13 #28): Score 4 never upgrades a home of Score 3 by accident.

let root: string
let home: string
let journalDir: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'score-v2-home-'))
  home = join(root, 'home')
  journalDir = join(root, 'journal')
  mkdirSync(home)
  vi.stubEnv('XDG_STATE_HOME', join(root, 'state'))
  vi.stubEnv('SCORE_V2_ACCEPT_HOME', undefined)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

const dbFile = (of = home) => join(of, 'score.db')
const marker = (of = home) =>
  existsSync(join(of, V2_HOME_FILE)) ? readFileSync(join(of, V2_HOME_FILE), 'utf8').trim() : null
const idOf = (of = home) => {
  const found = readHomeInstallation(of)
  return found.state === 'ok' ? found.id : null
}
/** Every file with its hash, but for the two side files SQLite makes when it opens a database, also only to read. */
function contents(of: string): Record<string, string> {
  if (!existsSync(of)) return {}
  return Object.fromEntries(
    readdirSync(of, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !/^score\.db-(?:wal|shm)$/.test(entry.name))
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((path) => [
        relative(of, path),
        createHash('sha256').update(readFileSync(path)).digest('hex'),
      ]),
  )
}
function applied(of = home): number {
  const sqlite = new DatabaseSync(dbFile(of), { readOnly: true })
  try {
    return (sqlite.prepare('SELECT count(*) AS n FROM schema_migrations').get() as { n: number }).n
  } catch {
    return 0
  } finally {
    sqlite.close()
  }
}
/** A home as Score 3 leaves it, known to the registry. */
function homeOfScore3(): void {
  expect(resolveInstallation({ journalDir, home })).toMatchObject({ ok: true })
  migrateAsScore3(home)
}
/** The part of a start that decides and migrates; `cutAt` stops it like a crash before that migration. */
function start(of = home, options: { mode?: 'fake' | 'live'; cutAt?: number } = {}): void {
  const config = loadConfig({
    SCORE_HOME: of,
    SCORE_MODE: options.mode ?? 'fake',
    SCORE_JOURNAL_DIR: journalDir,
  })
  let lock: { release(): void } | undefined
  let opened: ScoreDb | undefined
  try {
    initializeScoreState(
      config,
      (taken) => (lock = taken),
      (database) => {
        opened = database
        if (options.cutAt === undefined) return
        const tx = database.tx.bind(database)
        let next = options.cutAt - applied(of)
        database.tx = (fn) => {
          if (--next <= 0) throw new Error('cut off')
          return tx(fn)
        }
      },
    )
  } finally {
    opened?.close()
    lock?.release()
  }
}

const OWN = 'a'.repeat(16)
const OTHER = 'b'.repeat(16)
const DATABASES = ['none', 'empty', 'one', 'last of 3', 'a 0114 of 3', '0114'] as const
const MARKERS = [null, OWN, OTHER] as const
const INSTALLATIONS = ['ok', 'missing', 'corrupt'] as const
const ACCEPTS = ['none', 'this home', 'a link to it', 'another', 'relative', 'gone'] as const

/** What design 11.1 allows, said without the order the code asks in. */
function expected(
  database: (typeof DATABASES)[number],
  mark: string | null,
  installation: (typeof INSTALLATIONS)[number],
  accept: (typeof ACCEPTS)[number],
): HomeKind {
  const old = database === 'one' || database === 'last of 3' || database === 'a 0114 of 3'
  if (!old) return database === '0114' ? 'migrated' : 'new'
  const marked = installation === 'ok' && mark === OWN
  const accepted = accept === 'this home' || accept === 'a link to it'
  return marked ? 'own' : accepted ? 'accepted' : 'foreign'
}

describe('every kind of home', () => {
  test.each(DATABASES)('with this database: %s', (database) => {
    const link = join(root, 'link')
    const another = join(root, 'another')
    mkdirSync(another)
    symlinkSync(home, link)
    if (database !== 'none') {
      const sqlite = new DatabaseSync(dbFile())
      sqlite.exec('CREATE TABLE unrelated (id INTEGER)')
      if (database !== 'empty') {
        sqlite.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT)')
        const names = files.slice(0, database === 'one' ? 1 : LAST_V3)
        if (database === 'a 0114 of 3') names.push('0114_something_else.sql')
        if (database === '0114') names.push(files[LAST_V3]!)
        const insert = sqlite.prepare('INSERT INTO schema_migrations VALUES (?, ?)')
        names.forEach((name, at) => insert.run(at + 1, name))
      }
      sqlite.close()
    }
    const paths = {
      none: undefined,
      'this home': home,
      'a link to it': link,
      another,
      relative: relative(process.cwd(), home),
      gone: join(root, 'gone'),
    }
    for (const mark of MARKERS)
      for (const installation of INSTALLATIONS) {
        rmSync(join(home, V2_HOME_FILE), { force: true })
        rmSync(join(home, 'installation.json'), { force: true })
        if (mark !== null) writeV2Marker(home, mark)
        if (installation !== 'missing')
          writeFileSync(
            join(home, 'installation.json'),
            installation === 'ok' ? JSON.stringify({ version: 1, id: OWN }) : '{',
          )
        const before = contents(home)
        for (const accept of ACCEPTS)
          expect(
            readHomeKind(home, { SCORE_V2_ACCEPT_HOME: paths[accept] }),
            JSON.stringify({ mark, installation, accept }),
          ).toBe(expected(database, mark, installation, accept))
        expect(contents(home)).toEqual(before)
      }
  })

  test('a home without an id is never taken for a marked one', () => {
    const facts = { appliedMigrations: 3, has0114: false, acceptedHome: null, home: '/h' }
    expect(homeKind({ ...facts, marker: null, installationId: null })).toBe('foreign')
    expect(homeKind({ ...facts, marker: '', installationId: null })).toBe('foreign')
  })
})

describe('a home of Score 3', () => {
  test.each(['fake', 'live'] as const)('is refused untouched in %s mode', (mode) => {
    homeOfScore3()
    const before = [contents(home), contents(journalDir), contents(join(root, 'state'))]
    for (const accept of [undefined, root, relative(process.cwd(), home)]) {
      vi.stubEnv('SCORE_V2_ACCEPT_HOME', accept)
      expect(() => start(home, { mode })).toThrow(FOREIGN_HOME_SENTENCE)
    }
    expect([contents(home), contents(journalDir), contents(join(root, 'state'))]).toEqual(before)
    expect(marker()).toBeNull()
  })

  test('is recognised after a crash too, when its last writes are still beside the database', () => {
    // Everything in the side file only: the database file itself knows no migration.
    const crashed = join(root, 'crashed')
    mkdirSync(crashed)
    const db = openDatabase(dbFile(crashed))
    db.sqlite.exec(
      "CREATE TABLE schema_migrations (version INTEGER, name TEXT); INSERT INTO schema_migrations VALUES (1, 'x')",
    )
    const copy = join(root, 'copy')
    cpSync(crashed, copy, { recursive: true })
    db.close()
    const before = contents(copy)
    expect(() => start(copy)).toThrow(FOREIGN_HOME_SENTENCE)
    expect(contents(copy)).toEqual(before)
  })

  test('is upgraded when its path was accepted, and is marked only after the last migration', () => {
    homeOfScore3()
    vi.stubEnv('SCORE_V2_ACCEPT_HOME', home)
    expect(() => start(home, { cutAt: LAST_V3 + 1 })).toThrow('cut off')
    expect([applied(), marker()]).toEqual([LAST_V3, null])
    // Until 0114 is applied it is still a home of Score 3.
    vi.stubEnv('SCORE_V2_ACCEPT_HOME', undefined)
    expect(() => start()).toThrow(FOREIGN_HOME_SENTENCE)
    vi.stubEnv('SCORE_V2_ACCEPT_HOME', home)
    start()
    expect([applied(), marker()]).toEqual([files.length, idOf()])
    vi.stubEnv('SCORE_V2_ACCEPT_HOME', undefined)
    start()
  })

  test('that was copied needs both: whose copy it is, and an accepted path', () => {
    homeOfScore3()
    const copy = join(root, 'copy')
    cpSync(home, copy, { recursive: true })
    vi.stubEnv('SCORE_V2_ACCEPT_HOME', copy)
    const before = contents(copy)[relative(copy, dbFile(copy))]
    expect(() => start(copy)).toThrow(/confirm-copy/)
    expect(contents(copy)['score.db']).toBe(before)
    expect(marker(copy)).toBeNull()
    expect(confirmCopy({ journalDir, home: copy })).toMatchObject({ ok: true })
    // Confirming says whose copy it is, not that Score 4 may upgrade it.
    expect(marker(copy)).toBeNull()
    vi.stubEnv('SCORE_V2_ACCEPT_HOME', undefined)
    expect(() => start(copy)).toThrow(FOREIGN_HOME_SENTENCE)
    vi.stubEnv('SCORE_V2_ACCEPT_HOME', copy)
    start(copy)
    expect([applied(copy), marker(copy)]).toEqual([files.length, idOf(copy)])
    expect(applied()).toBe(LAST_V3)
  })
})

describe('a home of Score 4', () => {
  test('is marked with its own id when it is made', () => {
    start()
    expect(applied()).toBe(files.length)
    expect(idOf()).not.toBeNull()
    expect(marker()).toBe(idOf())
  })

  // Before the first, after it, in the middle, and on both sides of 0114.
  test.each([1, 2, 60, LAST_V3 + 1, LAST_V3 + 2])(
    'goes on after a first start that was cut off before migration %i',
    (cutAt) => {
      expect(() => start(home, { cutAt })).toThrow('cut off')
      expect(applied()).toBe(cutAt - 1)
      expect(marker()).toBe(idOf())
      start()
      expect(applied()).toBe(files.length)
    },
  )

  test('that was cut off and then moved waits for confirm-move', () => {
    expect(() => start(home, { cutAt: 60 })).toThrow('cut off')
    const moved = join(root, 'moved')
    cpSync(home, moved, { recursive: true })
    rmSync(home, { recursive: true })
    const before = contents(moved)['score.db']
    expect(() => start(moved)).toThrow(/confirm-move/)
    expect(contents(moved)['score.db']).toBe(before)
    expect(confirmMove({ journalDir, home: moved })).toMatchObject({ ok: true })
    start(moved)
    expect(applied(moved)).toBe(files.length)
  })

  test('that was copied starts before and after confirm-copy: 0114 came with it, the marker is not asked for', () => {
    start()
    const copy = join(root, 'copy')
    cpSync(home, copy, { recursive: true })
    start(copy)
    expect(confirmCopy({ journalDir, home: copy })).toMatchObject({ ok: true })
    expect(idOf(copy)).not.toBe(idOf())
    start(copy)
    expect(marker(copy)).toBe(idOf())
  })

  test('made while nobody can say which installation it is starts, and is not marked', () => {
    mkdirSync(journalDir)
    writeFileSync(join(journalDir, 'installations.json'), '{')
    start()
    expect([applied(), marker()]).toEqual([files.length, null])
    start()
  })

  // R2-1h: v2 can't tell this half-made home from one of Score 3. docs/SETUP.md names the way out this test walks.
  test('cut off while nobody could say which installation it is, goes on once the registry is right and its path accepted', () => {
    mkdirSync(journalDir)
    writeFileSync(join(journalDir, 'installations.json'), '{')
    expect(() => start(home, { cutAt: 60 })).toThrow('cut off')
    expect([applied(), marker()]).toEqual([59, null])
    expect(() => start()).toThrow(FOREIGN_HOME_SENTENCE)
    vi.stubEnv('SCORE_V2_ACCEPT_HOME', home)
    // Not before the registry is right: until then nobody knows whose home would be upgraded.
    expect(() => start()).toThrow(/registry/)
    expect(applied()).toBe(59)
    rmSync(join(journalDir, 'installations.json'))
    start()
    expect([applied(), marker()]).toEqual([files.length, idOf()])
    vi.stubEnv('SCORE_V2_ACCEPT_HOME', undefined)
    start()
    const setup = readFileSync(new URL('../../../docs/SETUP.md', import.meta.url), 'utf8')
    expect(setup).toContain('SCORE_V2_ACCEPT_HOME=')
    expect(setup).toContain(FOREIGN_HOME_SENTENCE.split(':')[0])
  })
})
