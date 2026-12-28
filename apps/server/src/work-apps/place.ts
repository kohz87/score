import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs' // prettier-ignore
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { AppError } from './types.ts'

// Where the things of a running app are: `<desks>/.apps/<id>/`, a folder that no agent may work in. Each start has a new one, and
// it is deleted when the app has ended.

export interface AppPlace {
  id: string
  top: string
  way: string
  socket: string
}
/** The kernel takes 107 bytes and a NUL. */
const SOCKET_PATH_MAX = 107
const appsFolder = (desks: string) => join(resolve(desks), '.apps')
const dataFolder = (desks: string) => join(resolve(desks), '.app-data')
const NO_PLACE = 'The place for the app’s database couldn’t be made.'

export function makeAppPlace(desks: string): AppPlace {
  const id = randomBytes(5).toString('hex')
  const top = join(appsFolder(desks), id)
  const place = { id, top, way: join(top, 'way') }
  const socket = join(place.way, 'app.sock')
  if (Buffer.byteLength(socket) > SOCKET_PATH_MAX)
    throw new AppError(
      `The path ${place.way} is too long. A person can choose a shorter folder for the agents’ workspaces.`,
    )
  mkdirSync(resolve(desks, '..'), { recursive: true })
  try {
    for (const path of [resolve(desks), appsFolder(desks), top, place.way]) ours(path)
  } catch (error) {
    // Half a place is of no use to anybody. Its name is new, so it is nobody else's.
    rmSync(top, { recursive: true, force: true })
    throw error
  }
  return { ...place, socket }
}
/** A folder of our own, that nobody else may open. Never through a link. */
function ours(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const found = lstatSync(path)
  if (!found.isDirectory() || found.uid !== process.getuid?.() || realpathSync(path) !== path)
    throw new AppError(`${path} isn’t a folder of Score’s own, so nothing is started in it.`)
  if ((found.mode & 0o077) !== 0) chmodSync(path, 0o700)
}
export const forgetAppPlace = ({ top }: AppPlace): Promise<void> =>
  rm(top, { recursive: true, force: true })
/** Of every app: only when none can be running. Links are removed as links. */
export const forgetAppPlaces = (desks: string): Promise<void> =>
  rm(appsFolder(desks), { recursive: true, force: true })
function namesIn(folder: string): string[] {
  try {
    return lstatSync(folder).isDirectory() ? readdirSync(folder) : []
  } catch {
    return []
  }
}

/** The database of a goal: `<desks>/.app-data/<goal>/`. The box sees only `folder`; `password` is made once, for the whole of it. */
export function databasePlace(desks: string, goalId: string): { folder: string; password: string } {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(goalId)) throw new AppError(NO_PLACE)
  const top = join(dataFolder(desks), goalId)
  const folder = join(top, 'database')
  mkdirSync(resolve(desks, '..'), { recursive: true })
  for (const path of [resolve(desks), dataFolder(desks), top, folder]) ours(path)
  const file = join(top, 'password')
  if (!existsSync(file)) writeFileSync(file, randomBytes(18).toString('hex'), { mode: 0o600 })
  return { folder, password: readFileSync(file, 'utf8') }
}
/** Which goals have one. */
export const databasesKept = (desks: string): string[] => namesIn(dataFolder(desks))
export const forgetDatabase = (desks: string, goalId: string): Promise<void> =>
  rm(join(dataFolder(desks), goalId), { recursive: true, force: true })
