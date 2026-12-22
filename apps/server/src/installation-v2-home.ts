// Whether this version may use a home (RT-runtime.md 11.1). Score 3 and Score 4 share the table names, so upgrading a home of
// Score 3 by accident could not be undone: it is refused before anything in it is written.
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { readHomeInstallation } from './installation-home.ts'
import { writeDurable } from './installation-io.ts'

export const V2_HOME_FILE = 'v2-home'
/** The first migration Score 3 doesn't have. */
const FIRST_V2_MIGRATION = 114
export const FOREIGN_HOME_SENTENCE =
  'This folder belongs to Score 3. Version 2 needs a folder of its own: set SCORE_HOME to a new one.'

export type HomeKind = 'new' | 'own' | 'migrated' | 'accepted' | 'foreign'

export interface HomeFacts {
  /** 0 when there is no database or no table. */
  appliedMigrations: number
  has0114: boolean
  /** Content of `v2-home`, trimmed. */
  marker: string | null
  /** The id in the home, or null when it has none or it can't be read. */
  installationId: string | null
  /** The real path SCORE_V2_ACCEPT_HOME names; null when it isn't set, isn't absolute or doesn't exist. */
  acceptedHome: string | null
  /** The home's real path. */
  home: string
}

export function homeKind(facts: HomeFacts): HomeKind {
  if (facts.has0114) return 'migrated'
  if (facts.appliedMigrations === 0) return 'new'
  if (facts.installationId !== null && facts.marker === facts.installationId) return 'own'
  if (facts.acceptedHome !== null && facts.acceptedHome === facts.home) return 'accepted'
  return 'foreign'
}

function readMarker(home: string): string | null {
  try {
    return readFileSync(join(home, V2_HOME_FILE), 'utf8').trim()
  } catch {
    return null
  }
}

function realPath(path: string | undefined): string | null {
  if (path === undefined || !isAbsolute(path)) return null
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

function migrationsIn(home: string): Pick<HomeFacts, 'appliedMigrations' | 'has0114'> {
  const file = join(home, 'score.db')
  if (!existsSync(file)) return { appliedMigrations: 0, has0114: false }
  const sqlite = new DatabaseSync(file, { readOnly: true })
  try {
    const table = sqlite
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
      .get()
    if (table === undefined) return { appliedMigrations: 0, has0114: false }
    const row = sqlite
      .prepare('SELECT count(*) AS applied, max(version) AS latest FROM schema_migrations')
      .get() as { applied: number; latest: number | null }
    return { appliedMigrations: row.applied, has0114: (row.latest ?? 0) >= FIRST_V2_MIGRATION }
  } finally {
    sqlite.close()
  }
}

/** Reads what `homeKind` needs, and writes nothing. */
export function readHomeKind(home: string, env: NodeJS.ProcessEnv): HomeKind {
  const installation = readHomeInstallation(home)
  return homeKind({
    ...migrationsIn(home),
    marker: readMarker(home),
    installationId: installation.state === 'ok' ? installation.id : null,
    acceptedHome: realPath(env.SCORE_V2_ACCEPT_HOME),
    home: realPath(home) ?? home,
  })
}

/** Throws for a home of Score 3. Runs under the home's lock and before the first write to it. */
export function assertV2Home(home: string, env: NodeJS.ProcessEnv): HomeKind {
  const kind = readHomeKind(home, env)
  if (kind === 'foreign') throw new Error(FOREIGN_HOME_SENTENCE)
  return kind
}

/** Says that the home is this version's. Needed only until 0114 is applied: an interrupted first start leaves fewer. */
export function writeV2Marker(home: string, installationId: string): void {
  writeDurable(join(home, V2_HOME_FILE), `${installationId}\n`)
}
