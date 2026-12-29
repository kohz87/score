import { createHash } from 'node:crypto'
import { HttpError } from '../../errors.ts'
import type { GitFolder } from '../git/git-run.ts'
import type { CopyGit, InCopy } from './copy-git.ts'
import { isThere } from './copy-place.ts'
import type { CopyRow, CopyStore } from './copy-store.ts'
import { AWAY, lostWords, notLooked } from './copy-words.ts'

// What goes with a copy when it is removed, as the person is told before (decision 239). Whatever can't be told is said too: a copy
// is never called merged when Score doesn't know it.

export interface Loss {
  /** In sentences; null: nothing. */
  lost: string | null
  /** Of the copy as it was looked at: another one whenever anything that could be lost is another. */
  seen: string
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
  store: Pick<CopyStore, 'cameInto'>
  /** Finishes a job that was cut off. */
  settle(row: CopyRow): Promise<void>
  assertCopy(row: CopyRow): Promise<void>
  folderOf(row: CopyRow): GitFolder
  sourceOf(row: CopyRow): Promise<GitFolder>
}): (row: CopyRow) => Promise<Loss> {
  const { git, store, settle, assertCopy, folderOf, sourceOf } = deps
  return async (row) => {
    let inIt: InCopy
    try {
      await settle(row)
      if (!(await isThere(row.root))) return { lost: null, seen: sumOf('gone') }
      await assertCopy(row)
      inIt = await git.inCopy(folderOf(row), store.cameInto(row.source))
    } catch (error) {
      const lost = notLooked(reasonOf(error))
      return { lost, seen: sumOf(lost) }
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
    const words = lostWords({ ...inIt, unmerged: unmerged.length + Number(inIt.more) })
    const lost = [why, words].filter((one) => one !== null).join(' ') || null
    return { lost, seen: sumOf(lost, inIt.state, unmerged) }
  }
}
