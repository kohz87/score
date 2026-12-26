import type { OutsideFolder } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../errors.ts'
import { settledMarks, type OutsideFile } from './outside-files.ts'

// The folders with words from outside, for the person: what is known of each file, and "This folder is fine" (decision 230).

const SHOWN = 50

/** Every folder that has such files now, or work that may write some. */
export function outsideFolders(sqlite: DatabaseSync): OutsideFolder[] {
  const { files, windows } = settledMarks(sqlite)
  const names = [...new Set([...files, ...windows].map(({ folder }) => folder))].sort()
  return names.map((folder) => {
    const mine = files.filter((file) => file.folder === folder)
    const seen = mine.reduce((last, { at }) => (at > last ? at : last), '')
    return {
      folder,
      files: mine
        .slice(0, SHOWN)
        .map(({ path, source, at, how }: OutsideFile) => ({ path, source, at, how })),
      more: Math.max(0, mine.length - SHOWN),
      working: windows.some((window) => window.folder === folder),
      seen: seen === '' ? null : seen,
    }
  })
}

/** The person looked: what stands there now counts as theirs. `seen`: up to where they saw it. Starts nothing. */
export function clearFolder(sqlite: DatabaseSync, folder: string, seen: string): void {
  const known = outsideFolders(sqlite).find((one) => one.folder === folder)
  if (!known) return
  if (known.working)
    throw new HttpError(409, 'conflict', 'Work with words from outside is going on in this folder. Look again when it has ended.') // prettier-ignore
  if (known.seen !== null && known.seen > seen)
    throw new HttpError(
      409,
      'conflict',
      'More files have come since you looked. Look at them first.',
    )
  sqlite.prepare('DELETE FROM outside_files WHERE folder = ?').run(folder)
}
