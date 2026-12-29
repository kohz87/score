import { constants as C } from 'node:fs'
import { lstat, open, unlink, type FileHandle } from 'node:fs/promises'
import path from 'node:path'
import { assertAllowedSegments } from '../../workspace/policy.ts'
import { WorkspaceAccess, type DirHandle } from '../../workspace/workspace-access.ts'
import type { Brought } from '../../domain/goals/work/place.ts'
import { idsOf } from './brought.ts'
import { mayHoldKeys } from './keys-in.ts'
import { filesAbove } from './copy-place.ts'
import type { ProjectLook } from './work-copies.ts'

// Files that Git doesn't know and that the person ticked: Score puts them into the goal's copy (decision 241). Only single files
// that a coding program reads by itself, never one with keys, and never through a link.

const MOST_BYTES = 1024 * 1024
/** Git's own list of what it ignores in one copy. */
const EXCLUDE = '.git/info/exclude'
export const KEYS = 'This file may have a key in it.'
/** Offered at most, with those from above. */
export const BRING_MAX = 50

export const allowed = (name: string): boolean => {
  try {
    assertAllowedSegments(name.split('/'), 'read')
    return !/(?:^|\/)\.git(?:\/|$)|(?:^|\/)\.gitmodules$|[\n\r\\]/.test(name)
  } catch {
    return false
  }
}
/** Their names in the project. Git's own and what the program remembers can't come along; for what lies above see `above.ts`. */
export function bringable({ source, leftOut }: Pick<ProjectLook, 'source' | 'leftOut'>): string[] {
  return leftOut
    .filter(({ where }) => where === 'project')
    .map((one) => path.relative(source, one.path))
    .filter(allowed)
}

export async function readFrom(source: WorkspaceAccess, name: string): Promise<Buffer> {
  const parts = name.split('/')
  const folder = await source.strictParent(parts.slice(0, -1))
  try {
    const file = await open(
      `${folder.base}/${parts.at(-1)}`,
      C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK,
    )
    try {
      const found = await file.stat()
      if (!found.isFile() || found.size > MOST_BYTES) throw new Error('This isn’t a small file.')
      const held = Buffer.alloc(MOST_BYTES + 1)
      let size = 0
      for (;;) {
        const { bytesRead } = await file.read(held, size, held.length - size, size)
        size += bytesRead
        if (bytesRead === 0 || size > MOST_BYTES) break
      }
      if (size > MOST_BYTES) throw new Error('This isn’t a small file.')
      return held.subarray(0, size)
    } finally {
      await file.close()
    }
  } finally {
    await folder.close()
  }
}
async function writeTo(folder: DirHandle, name: string, text: Buffer | string, flags: number) {
  let file: FileHandle | undefined
  try {
    file = await open(
      `${folder.base}/${name}`,
      C.O_WRONLY | C.O_CREAT | C.O_NOFOLLOW | flags,
      0o600,
    )
    await file.writeFile(text)
  } finally {
    await file?.close()
  }
}
/** Never over a file that is there. */
export async function writeNew(to: WorkspaceAccess, name: string, text: Buffer): Promise<void> {
  const parts = name.split('/')
  const folder = await to.madeParent(parts.slice(0, -1), () => undefined)
  try {
    await writeTo(folder, parts.at(-1)!, text, C.O_EXCL)
  } finally {
    await folder.close()
  }
}
async function drop(from: WorkspaceAccess, name: string): Promise<void> {
  const parts = name.split('/')
  const folder = await from.strictParent(parts.slice(0, -1)).catch(() => null)
  if (!folder) return
  try {
    await unlink(`${folder.base}/${parts.at(-1)}`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  } finally {
    await folder.close()
  }
}
/** A name as Git's list of ignored files takes it: this one file and no other. */
const pattern = (name: string): string => `/${name.replace(/[*?[\]!# ]/g, (sign) => `\\${sign}`)}`

const linesIn = (copy: string): Promise<Set<string>> =>
  readFrom(new WorkspaceAccess(copy, []), EXCLUDE).then(
    (text) => new Set(text.toString().split('\n')),
    () => new Set(),
  )
/** Whether it lies there and isn't surely as it came: `known` has the ids of all that was ever brought. */
async function isChanged(folder: string, name: string, known: ReadonlySet<string>) {
  const st = await lstat(path.join(folder, name)).catch(() => null)
  if (st === null || st.isDirectory()) return false
  const text = await readFrom(new WorkspaceAccess(folder, []), name).catch(() => null)
  return text === null || !idsOf(text).some((id) => known.has(id))
}
/** What the next goal would take away or put in place anew, and nobody could make again: names in the copy, and files above it. */
export async function changedSince(
  copy: string,
  { theirs, wanted }: { theirs: readonly string[]; wanted: readonly string[] },
  known: ReadonlySet<string>,
): Promise<{ inside: string[]; above: string[] }> {
  const lines = await linesIn(copy)
  const names = new Set([...theirs, ...wanted.filter((name) => lines.has(pattern(name)))])
  const [inside, above]: [string[], string[]] = [[], []]
  for (const name of names) if (await isChanged(copy, name, known)) inside.push(name)
  for (const file of await filesAbove(copy))
    if (await isChanged(path.dirname(file), path.basename(file), known)) above.push(file)
  return { inside, above }
}

/**
 * What the goal before brought into this copy goes, with its lines in Git's list: the next branch then has such a file only when the
 * project has it. Returns those that couldn't go.
 */
export async function takeAway(copy: string, names: readonly string[]): Promise<string[]> {
  const at = new WorkspaceAccess(copy, [])
  const stayed: string[] = []
  for (const name of names)
    await drop(at, name).catch(() => {
      stayed.push(name)
    })
  // Byte for byte: other lines aren't Score's.
  const text = await readFrom(at, EXCLUDE).then((found) => found.toString('latin1'), () => '') // prettier-ignore
  const gone = new Set(names.map((name) => Buffer.from(pattern(name)).toString('latin1')))
  const left = text.split('\n').filter((line) => !gone.has(line)).join('\n') // prettier-ignore
  if (left === text) return stayed
  const info = await at.strictParent(['.git', 'info'])
  try {
    await writeTo(info, 'exclude', Buffer.from(left, 'latin1'), C.O_TRUNC)
  } finally {
    await info.close()
  }
  return stayed
}

/** Names that Git leaves alone in this copy from now on, whatever the project says of them. */
export async function ignoreAlso(copy: WorkspaceAccess, names: readonly string[]): Promise<void> {
  const info = await copy.madeParent(['.git', 'info'], () => undefined)
  try {
    await writeTo(info, 'exclude', `\n${names.map(pattern).join('\n')}\n`, C.O_APPEND)
  } finally {
    await info.close()
  }
}

export interface Came {
  brought: Brought[]
  missed: string[]
}
/**
 * Before any file is there Git is told not to commit it; a rule of the project may say otherwise, and then `brought.ts` holds.
 * `remember` is told of each before it is written. `evenKeys`: names that the person ticked although there may be a key in them.
 */
export async function bringAlong(
  source: string,
  copy: string,
  names: readonly string[],
  remember: (one: Brought) => void,
  evenKeys: ReadonlySet<string> = new Set(),
): Promise<Came> {
  const wanted = names.filter(allowed)
  // What Score brought before stands in Git's list already.
  const before = await linesIn(copy)
  const missed = names.filter((name) => !allowed(name))
  const brought: Brought[] = []
  if (wanted.length === 0) return { brought, missed }
  const [from, to] = [new WorkspaceAccess(source, []), new WorkspaceAccess(copy, [])]
  await ignoreAlso(to, wanted)
  for (const name of wanted)
    try {
      const text = await readFrom(from, name)
      if (!evenKeys.has(name) && mayHoldKeys(name, text.toString())) throw new Error(KEYS)
      // As it is in the project now. One that the branch has stays as it is there.
      if (before.has(pattern(name))) await drop(to, name)
      const one: Brought = { name, place: name, ids: idsOf(text) }
      remember(one)
      await writeNew(to, name, text)
      brought.push(one)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') missed.push(name)
    }
  return { brought, missed }
}
