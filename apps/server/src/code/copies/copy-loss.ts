import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import type { GoalOldCopy } from '@score/contract'
import { HttpError } from '../../errors.ts'
import type { GitFolder } from '../git/git-run.ts'
import type { CopyGit, InCopy } from './copy-git.ts'
import { isThere } from './copy-place.ts'
import type { CopyRow, CopyStore } from './copy-store.ts'
import { AWAY, lostWords, notLooked } from './copy-words.ts'
import { changedSince } from './bring-along.ts'
import { KEEP_DAYS, type RemovedCopies } from './removed-copies.ts'

// What is only in a copy, as the person is told before it is removed (decision 239), and what becomes of it (decision 259). Whatever
// can't be told is said too: a copy is never called merged when Score doesn't know it.

/** `seen`: of the copy as it was looked at, so another one whenever anything of this is another. */
export type Loss = GoalOldCopy
export const GONE: Loss = {
  ...{ lost: null, seen: 'gone', kept: [], more: { places: 0, files: 0 }, goes: [] },
  ...{ where: null, days: KEEP_DAYS, stays: null },
}

const sumOf = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex')
/** What a person can be told; any other failure is Score's own. */
const reasonOf = (error: unknown): string => {
  if (error instanceof HttpError && error.message !== AWAY) return error.message
  throw error
}

export function createCopyLoss(deps: {
  git: Pick<CopyGit, 'project' | 'inCopy' | 'unmerged'>
  store: Pick<CopyStore, 'cameInto' | 'neverIn'>
  removed: Pick<RemovedCopies, 'look'>
  /** Finishes a job that was cut off. */
  settle(row: CopyRow): Promise<void>
  assertCopy(row: CopyRow): Promise<void>
  folderOf(row: CopyRow): GitFolder
  sourceOf(row: CopyRow): Promise<GitFolder>
}): (row: CopyRow) => Promise<Loss> {
  const { git, store, removed, settle, assertCopy, folderOf, sourceOf } = deps
  async function above(row: CopyRow): Promise<{ count: number; state: unknown[] }> {
    const known = new Set(store.neverIn(row.source).ids)
    const files = (await changedSince(row.root, { theirs: [], wanted: [] }, known)).above
    const state: unknown[] = []
    for (const file of files) {
      const st = await lstat(file, { bigint: true }).catch(() => null)
      state.push([file, ...[st?.ino, st?.size, st?.mtimeNs, st?.ctimeNs].map(String)])
    }
    return { count: files.length, state }
  }
  return async (row) => {
    // Its folders above may be there without it.
    const beside = await above(row)
    const aboveIt = beside.count > 0 ? [{ name: 'Above the copy', count: beside.count }] : []
    const nothing = { kept: aboveIt, more: GONE.more, days: KEEP_DAYS }
    let inIt: InCopy
    let becomes: Awaited<ReturnType<RemovedCopies['look']>>
    try {
      await settle(row)
      if (!(await isThere(row.root)) && beside.count === 0) return GONE
      becomes = await removed.look(row)
    } catch (error) {
      const lost = notLooked(reasonOf(error))
      return { ...GONE, ...nothing, lost, seen: sumOf(lost, beside.state) }
    }
    try {
      await assertCopy(row)
      inIt = await git.inCopy(folderOf(row), store.cameInto(row.source))
    } catch (error) {
      const lost = notLooked(reasonOf(error))
      return { ...nothing, ...becomes, lost, seen: sumOf(lost, beside.state) }
    }
    let why: string | null = null
    let unmerged: string[] = []
    try {
      const project = await sourceOf(row)
      const { main } = await git.project(project)
      unmerged = await git.unmerged(project, main, inIt.tips)
    } catch (error) {
      why = reasonOf(error)
    }
    const [{ first, places, files }, n] = [inIt.places, unmerged.length + Number(inIt.more)]
    const words = lostWords({ ...inIt, unmerged: n, above: beside.count })
    const lost = [why, words].filter((one) => one !== null).join(' ') || null
    const shown = first.reduce((sum, { count }) => sum + count, 0)
    return {
      ...{ lost, seen: sumOf(lost, inIt.state, unmerged, beside.state), days: KEEP_DAYS },
      ...{ kept: [...aboveIt, ...first], ...becomes },
      more: { places: places - first.length, files: files - shown },
    }
  }
}
