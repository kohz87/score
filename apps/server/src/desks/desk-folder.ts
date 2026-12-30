import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  constants,
  existsSync,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { closeBound, O_PATH } from '../runtimes/confine/open-bound.ts'
import type { LocalProcess } from '../runtimes/score/sandbox/local-ending.ts'
import { isInside } from '../workspace/policy.ts'
import { DeskError, type DeskId, type DeskPaths, type ScreenKind } from './types.ts'

// The folder of a desk: `<base>/desks/<id>/`. The box sees `box/` and can change everything in it, also swap a socket for a
// link to another desk's. So Score never opens a name in there: once the sockets are made, each gets a second name in
// `sockets/`, which the box can't see. A second name stays with the socket, whatever happens to the first.
// A desktop runs any program, and one could fill the disk. So all it can write to is in the box's own memory (LD-25), its sockets too, and in
// `sockets/` are links to handles that Score holds on them.

export interface DeskPlace {
  /** All that the box sees. A desktop has another one than the browser of the same agent, whose sign-ins it must not see, and only reads it. */
  box: string
  kind: ScreenKind
  /** The copy of the program that operates a desktop. The box sees it read-only. */
  program: string
  /** The browser's profile: it stays between uses, and so does a sign-in. A desktop keeps nothing. */
  profile: string
  /** The sockets' names in the box. */
  inside: { rfb: string; control: string; proxy: string; end: string }
  /** Their names for Score. */
  paths: DeskPaths
  /** Whoever connects asks the box for a quiet end. */
  end: string
}

/** HOME in the box of a desk: in memory, and gone with the box. */
export const DESK_HOME = '/home/desk'
/** The kernel takes 107 bytes and a NUL. */
const SOCKET_PATH_MAX = 107
const ID = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/

/** A folder of our own, that nobody else may open. Never through a link. */
function own(path: string, narrow = true): void {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const found = lstatSync(path)
  if (!found.isDirectory() || found.uid !== process.getuid?.())
    throw new DeskError(`${path} isn’t a folder of Score’s own, so no screen is started in it.`)
  // A box may have taken the rights from Score itself.
  if (narrow && (found.mode & 0o777) !== 0o700) chmodSync(path, 0o700)
}

/**
 * Removes what a box wrote, while nothing of the box runs. It can have locked its folders, or put one in the other until no path
 * reaches them: so each is unlocked and brought up to the top before its own are looked at. No link is followed, and a name is
 * bytes, for it needn't be text.
 */
export function clearAway(path: string): void {
  try {
    return rmSync(path, { recursive: true, force: true })
  } catch {
    if (!lstatSync(path).isDirectory()) throw new DeskError(`${path} can’t be removed.`)
  }
  chmodSync(path, 0o700)
  const top = `${path}/.clear-${randomUUID()}-`
  const folders: (string | Buffer)[] = [path]
  let n = 0
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop())
    for (const entry of readdirSync(folder, { withFileTypes: true, encoding: 'buffer' })) {
      if (!entry.isDirectory()) continue
      const from = Buffer.concat([Buffer.from(folder), Buffer.from('/'), entry.name])
      const to = `${top}${(n += 1)}`
      chmodSync(from, 0o700)
      renameSync(from, to)
      folders.push(to)
    }
  rmSync(path, { recursive: true, force: true })
}

/** Where the desk's things are. Makes nothing. */
export function deskPlace(
  base: string,
  id: DeskId,
  forbidden: readonly string[],
  kind: ScreenKind = 'browser',
): DeskPlace {
  if (!ID.test(id)) throw new DeskError('This agent’s name can’t be the name of a folder.')
  const top = resolve(base, 'desks', id)
  if (forbidden.some((wall) => isInside(wall, top) || isInside(top, wall)))
    throw new DeskError('The folder for screens lies in one that programs must not see.')
  const box = join(top, kind === 'browser' ? 'box' : 'desktop')
  const makes = kind === 'browser' ? box : DESK_HOME
  const folder = join(top, 'sockets')
  const paths = {
    folder,
    rfb: join(folder, 'rfb.sock'),
    control: join(folder, 'control.sock'),
    proxy: join(folder, 'proxy.sock'),
    kind,
  }
  if (Buffer.byteLength(paths.control) > SOCKET_PATH_MAX)
    throw new DeskError(
      `The path ${folder} is too long for a screen’s sockets. Choose a shorter folder for the agents’ workspaces.`,
    )
  return {
    ...{ box, kind },
    ...{ program: join(top, 'program'), profile: join(box, 'profile') },
    inside: {
      rfb: join(makes, 'rfb.sock'),
      control: join(makes, 'control.sock'),
      proxy: join(box, 'proxy.sock'),
      end: join(makes, 'end.sock'),
    },
    paths,
    end: join(folder, 'end.sock'),
  }
}

/** Before a start, when nothing of this desk runs: the folders are there, and no socket of an earlier start. */
export function prepareDesk(base: string, place: DeskPlace): void {
  // It can hold other things, and keeps the rights it has.
  own(base, false)
  if (realpathSync(base) !== resolve(base))
    throw new DeskError(`${base} is reached through a link, so no screen is started in it.`)
  own(join(base, 'desks'))
  own(resolve(place.box, '..'))
  // Nothing in here is worth keeping, and a link is removed as a link.
  rmSync(place.paths.folder, { recursive: true, force: true })
  // Programs and pages wrote in there: a desktop starts empty.
  clearAway(place.program)
  if (place.kind === 'desktop') {
    clearAway(place.box)
    own(place.program)
  }
  for (const path of [place.paths.folder, place.box]) own(path)
  if (place.kind === 'desktop') return
  for (const path of Object.values(place.inside)) clearAway(path)
  own(place.profile)
}

/** Score's proxy listens by its name in `sockets/`; the box gets a second one. */
export const showProxy = (place: DeskPlace): void => linkSync(place.paths.proxy, place.inside.proxy)

/** Score's hold on the sockets of a box. An open handle would keep the memory of a box that has ended. */
export interface HeldSockets {
  close(): void
}

/** The whole of a box as its own first program sees it, from outside. Only Score's own user may look. */
export function rootOf({ processes }: LocalProcess): string {
  const inside = processes[1]
  if (!inside) throw new DeskError(NOT_ITS_SOCKETS)
  return `/proc/${inside.pid}/root`
}

/** A handle on the socket with this path in the box, reached through no link: that would lead to a place of this computer. */
function handleOn(root: string, path: string): number {
  let at = openSync(root, O_PATH | constants.O_DIRECTORY)
  for (const name of path.split('/').filter(Boolean)) {
    const from = at
    try {
      at = openSync(`/proc/self/fd/${from}/${name}`, O_PATH | constants.O_NOFOLLOW)
    } finally {
      closeBound([from])
    }
  }
  const found = fstatSync(at)
  if (found.isSocket() && found.uid === process.getuid?.()) return at
  closeBound([at])
  throw new DeskError(NOT_ITS_SOCKETS)
}

/** After the box has made its sockets, and before anybody is told where they are. `root`: `rootOf`. */
export function takeSockets(place: DeskPlace, root: string): HeldSockets {
  if (place.kind === 'browser') {
    linkSockets(place)
    return { close: () => undefined }
  }
  const links: string[] = []
  const open: number[] = []
  const close = () => {
    // The links first: a number that is closed can be another file's in a moment.
    for (const path of links.splice(0)) rmSync(path, { force: true })
    closeBound(open.splice(0))
  }
  try {
    for (const [from, to] of socketsOf(place)) {
      const handle = handleOn(root, from)
      open.push(handle)
      symlinkSync(`/proc/${process.pid}/fd/${handle}`, to)
      links.push(to)
    }
  } catch (error) {
    close()
    throw error instanceof DeskError ? error : new DeskError(NOT_ITS_SOCKETS, { cause: error })
  }
  return { close }
}

const NOT_ITS_SOCKETS = 'The screen made something else than its sockets.'
const socketsOf = ({ inside, paths, end }: DeskPlace) =>
  [
    [inside.rfb, paths.rfb],
    [inside.control, paths.control],
    [inside.end, end],
  ] as const

function linkSockets(place: DeskPlace): void {
  for (const [from, to] of socketsOf(place)) {
    linkSync(from, to)
    // Looked at under the name that nobody can change any more. A link would have been linked as a link.
    const found = lstatSync(to)
    if (!found.isSocket() || found.uid !== process.getuid?.()) {
      rmSync(to, { force: true })
      throw new DeskError(NOT_ITS_SOCKETS)
    }
  }
}

/** What operates a desktop was removed: neither does a desk keep its copy, but for one that is on. A box only reads that folder. */
export function dropPrograms(desks: readonly string[], on: readonly DeskId[]): void {
  for (const folder of desks) {
    if (!existsSync(folder)) continue
    for (const id of readdirSync(folder))
      if (!on.includes(id)) clearAway(join(folder, id, 'program'))
  }
}

/** "Forget this browser": only while the desk is off. */
export const forgetProfile = (place: DeskPlace): void => clearAway(place.profile)
