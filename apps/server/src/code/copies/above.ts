import { lstat, readdir } from 'node:fs/promises'
import path from 'node:path'
import { WorkspaceAccess } from '../../workspace/workspace-access.ts'
import type { Brought } from '../../domain/goals/work/place.ts'
import { allowed, KEYS, readFrom, writeNew, type Came } from './bring-along.ts'
import { idsOf } from './brought.ts'
import { emptyAbove, levelsAbove } from './copy-place.ts'
import { mayHoldKeys } from './keys-in.ts'
import type { LeftOut } from './left-out.ts'

// Instructions in the folders above a project, which a coding program reads there and not in a copy that lies elsewhere (decision
// 242). The ones that the person ticks are put into folders above the copy that are only this copy's: as many levels up as they
// lie above the project, and so outside the copy's Git. Settings and checks from above never come along.

const READ =
  /^(?:CLAUDE\.md|CLAUDE\.local\.md|AGENTS\.md|\.claude\/CLAUDE\.md|\.claude\/rules\/.+\.md)$/
/** Offered at most, so that a folder full of rules hides none of the project's own files. */
export const ABOVE_MAX = 25
const LOOKED_MAX = 500

interface At {
  /** The folder above the project that it is the program's file of. */
  folder: string
  /** Its name there. */
  name: string
}
/** Null: no program reads this file for the project. */
export function placeAbove(source: string, file: string): At | null {
  for (let folder = path.dirname(source); ; folder = path.dirname(folder)) {
    const name = path.relative(folder, file)
    if (READ.test(name) && path.join(folder, name) === file) return { folder, name }
    if (folder === path.dirname(folder)) return null
  }
}
/** How many folders above the copy it takes for this one. */
const levelOf = (source: string, { folder }: At): number =>
  path.relative(folder, source).split('/').length
/** Where it lies for a copy. */
export const besideCopy = (source: string, copy: string, { folder, name }: At): string =>
  path.join(copy, path.relative(source, folder), name)

export interface Above {
  /** Whole paths. */
  files: string[]
  /** There may be more. */
  more: boolean
  /** So many folders above the copy hold all of these. */
  levels: number
  /** For the person: what else lies there and stays there. */
  note: string | null
}
export async function above(source: string, leftOut: readonly LeftOut[]): Promise<Above> {
  const files: string[] = []
  const others: string[] = []
  let [looked, more, levels] = [0, false, 0]
  const walk = async (file: string): Promise<void> => {
    if (more) return
    looked += 1
    if (looked > LOOKED_MAX) return void (more = true)
    const st = await lstat(file).catch(() => null)
    if (st?.isDirectory())
      for (const name of (await readdir(file).catch(() => [])).sort())
        await walk(path.join(file, name))
    // A link isn't followed, so it can't come along.
    if (!st?.isFile()) return
    const at = placeAbove(source, file)
    if (at === null || !allowed(at.name) || !allowed(file.slice(1))) return
    if (files.length === ABOVE_MAX) return void (more = true)
    files.push(file)
    levels = Math.max(levels, levelOf(source, at))
  }
  for (const { where, kind, path: file } of leftOut)
    if (where === 'above') {
      const before = files.length
      if (kind !== 'settings' && kind !== 'checks') await walk(file)
      if (files.length === before && !more) others.push(file)
    }
  const note = others.length
    ? `These lie above the project and don’t come along: ${others.join(', ')}.`
    : null
  return { files, more, levels, note }
}

/** Puts exactly these above the copy, the outermost first; what an earlier goal brought goes. */
export async function bringAbove(
  source: string,
  copy: string,
  files: readonly string[],
  remember: (one: Brought) => void,
  evenKeys: ReadonlySet<string> = new Set(),
): Promise<Came> {
  const missed: string[] = []
  const brought: (Brought & { levels: number })[] = []
  const levels = levelsAbove(copy)
  if (levels > 0) await emptyAbove(copy)
  for (const file of files) {
    const at = placeAbove(source, file)
    // A copy from before has no folders of its own above it, and what lay there other copies would read too.
    if (at === null || !allowed(at.name) || levelOf(source, at) > levels) {
      missed.push(file)
      continue
    }
    try {
      const text = await readFrom(new WorkspaceAccess(at.folder, []), at.name)
      if (!evenKeys.has(file) && mayHoldKeys(at.name, text.toString())) throw new Error(KEYS)
      const to = path.join(copy, path.relative(source, at.folder))
      const one: Brought = { name: file, place: besideCopy(source, copy, at), ids: idsOf(text) }
      remember(one)
      await writeNew(new WorkspaceAccess(to, []), at.name, text)
      brought.push({ ...one, levels: levelOf(source, at) })
    } catch {
      missed.push(file)
    }
  }
  brought.sort((a, b) => b.levels - a.levels)
  return { brought: brought.map(({ name, place, ids }) => ({ name, place, ids })), missed }
}
