import { existsSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BoxPlan } from '../connector-programs/box-start.ts'
import { DEFAULT_PATH, type Confinement, type Layer } from '../runtimes/confine/args.ts'
import { DESK_PROGRAMS } from '../desks/box/start.ts'
import { isInside } from '../workspace/policy.ts'
import { FILE_MAX_BYTES } from './disk-watch.ts'
import type { Postgres } from './postgres.ts'

// What an app sees in its box (decision 250): the system with its Chrome, Node with npm, the goal's copy and /tmp, which is in
// memory, as far as the limit of its box goes; with a database, that one's folder. Of the person's own project it sees the packages, and can't change them. No network,
// nothing else of the person's home, and no other copy.

/** In memory, new with each box; `app.mjs` makes it. */
const HOME_IN_BOX = '/tmp/home'
const PRLIMIT = '/usr/bin/prlimit'
export const APP_IN_BOX = fileURLToPath(new URL('./box/app.mjs', import.meta.url))

export interface AppPlan {
  copy: string
  way: string
  socket: string
  argv: readonly string[]
  port: number
  /** What the copy lacks of the packages. */
  layers: readonly Layer[]
  prepare: readonly { argv: readonly string[]; text: string; onlyNew: boolean }[]
  database: BoxDatabase | null
}
export interface BoxDatabase {
  postgres: Postgres
  /** Its own folder, kept for the goal. */
  folder: string
  /** This start of the computer. */
  boot: string
  variable: string
  fresh: boolean
}
/** Its exit when the database or a command before the app failed (`box/app.mjs`). */
export const NOT_PREPARED = 123
export const DATABASE_ENDED = 124
/** Damaged data, or those of another version of PostgreSQL. Never of a database that is new. */
export const DATA_BROKEN = 125
export const PREPARE_MS = 10 * 60_000
export const databasePort = (app: number) => (app === 5432 ? 5433 : 5432)

/** The computer's Chrome, a program of the system beside /usr: apps make PDFs with it. It has nothing of the person. */
const CHROME = dirname(DESK_PROGRAMS.browser)

/** npm lies beside Node, and only its own folder is shown. */
function npmBeside(node: string): string[] {
  const modules = join(dirname(node), '..', 'lib', 'node_modules')
  return existsSync(join(modules, 'npm')) ? [realpathSync(modules)] : []
}

export function appConfinement(plan: AppPlan, node: string): Confinement {
  const { copy, way, socket, argv, port, layers, prepare, database } = plan
  const inside = {
    ...{ file: argv[0]!, args: argv.slice(1), cwd: copy, port, socket },
    prepare: prepare.map(({ argv: [file, ...args], text, onlyNew }) => ({
      file,
      args,
      text,
      onlyNew,
    })),
    prepareMs: PREPARE_MS,
    database: database && {
      ...{ bin: database.postgres.bin, libs: database.postgres.libs, port: databasePort(port) },
      ...{ folder: database.folder, boot: database.boot, variable: database.variable },
      fresh: database.fresh,
    },
    env: {
      PATH: [join(copy, 'node_modules', '.bin'), dirname(node), DEFAULT_PATH].join(':'),
      ...{ HOME: HOME_IN_BOX, TMPDIR: '/tmp', LANG: 'C.UTF-8', PORT: String(port) },
      // It must not try to show itself: it has no screen.
      BROWSER: 'none',
    },
  }
  const shown = [dirname(node), ...npmBeside(node), dirname(APP_IN_BOX), way]
  if (existsSync(DESK_PROGRAMS.browser)) shown.push(realpathSync(CHROME))
  if (database?.postgres.shown) shown.push(database.postgres.shown)
  return {
    // The kernel holds each file that it writes to this size.
    program: PRLIMIT,
    args: [`--fsize=${FILE_MAX_BYTES}`, '--', node, APP_IN_BOX, JSON.stringify(inside)],
    programFolders: [...new Set(shown)].filter((path) => !isInside('/usr', path)),
    writableFolders: database ? [database.folder] : [],
    layers,
    workspace: copy,
    workspaceWritable: true,
    network: false,
    resolvConf: null,
    home: '/home/app',
    env: { PATH: DEFAULT_PATH, LANG: 'C.UTF-8' },
  }
}

/** For `startProgram`: all it takes of a plan when the confinement is given. */
export const planOf = (
  id: string,
  { way, socket }: AppPlan,
  values: BoxPlan['values'],
): BoxPlan => ({
  ...{
    id,
    own: way,
    values,
    place: { way, socket },
    args: [],
    code: null,
    internet: false,
    folders: [],
  },
  starts: { with: 'itself', file: null },
})
