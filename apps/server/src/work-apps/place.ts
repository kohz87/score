import { randomBytes } from 'node:crypto'
import { chmodSync, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { AppError } from './types.ts'

// Where the things of a running app are: `<desks>/.apps/<id>/`, a folder that no agent may work in. Each start has a new one, and
// it is deleted when the app has ended.

export interface AppPlace {
  id: string
  top: string
  /** The app's HOME, and the only place beside the copy where it can write. */
  own: string
  way: string
  socket: string
}
/** The kernel takes 107 bytes and a NUL. */
const SOCKET_PATH_MAX = 107
const appsFolder = (desks: string) => join(resolve(desks), '.apps')

export function makeAppPlace(desks: string): AppPlace {
  const id = randomBytes(5).toString('hex')
  const top = join(appsFolder(desks), id)
  const place = { id, top, own: join(top, 'own'), way: join(top, 'way') }
  const socket = join(place.way, 'app.sock')
  if (Buffer.byteLength(socket) > SOCKET_PATH_MAX)
    throw new AppError(
      `The path ${place.way} is too long. A person can choose a shorter folder for the agents’ workspaces.`,
    )
  mkdirSync(resolve(desks, '..'), { recursive: true })
  for (const path of [resolve(desks), appsFolder(desks), top, place.own, place.way]) ours(path)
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
