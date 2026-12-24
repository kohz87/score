import { chmodSync, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { ProgramError } from './types.ts'

// Where a program's things are: `<desks>/.connectors/<id>/`. The folder of the desks is one that no agent may work in and no
// box may show (`deskFolders`), and no agent's name begins with a dot. The box sees `own/` and can write only there; the code
// and the way out are shown read-only.

export interface ProgramPlace {
  top: string
  /** The program's own folder. It stays between starts. */
  own: string
  /** Holds the socket of Score's web proxy, and nothing else. */
  way: string
  socket: string
}

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
/** The kernel takes 107 bytes and a NUL. */
const SOCKET_PATH_MAX = 107

/** Makes nothing. `base`: the folder of all desks. */
export function programPlace(base: string, id: string): ProgramPlace {
  if (!ID.test(id)) throw new ProgramError('This connector’s ID can’t be the name of a folder.')
  const top = join(resolve(base), '.connectors', id)
  const way = join(top, 'way')
  const socket = join(way, 'proxy.sock')
  if (Buffer.byteLength(socket) > SOCKET_PATH_MAX)
    throw new ProgramError(
      `The path ${way} is too long. Choose a shorter folder for the agents’ workspaces.`,
    )
  return { top, own: join(top, 'own'), way, socket }
}

/** A folder of our own, that nobody else may open. Never through a link. */
function own(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const found = lstatSync(path)
  if (!found.isDirectory() || found.uid !== process.getuid?.() || realpathSync(path) !== path)
    throw new ProgramError(`${path} isn’t a folder of Score’s own, so nothing is started in it.`)
  if ((found.mode & 0o077) !== 0) chmodSync(path, 0o700)
}

export function preparePlace(base: string, place: ProgramPlace): void {
  mkdirSync(resolve(base, '..'), { recursive: true })
  for (const path of [resolve(base), resolve(place.top, '..'), place.top, place.own, place.way])
    own(path)
}

/** Everything of it. Links are removed as links. */
export const forgetPlace = (place: ProgramPlace): Promise<void> =>
  rm(place.top, { recursive: true, force: true })
