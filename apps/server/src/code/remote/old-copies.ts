import type { DatabaseSync } from 'node:sqlite'
import { rm } from 'node:fs/promises'
import type { FolderRef } from '@score/contract'
import type { ScoreDb } from '../../db/index.ts'
import { lifecycleOf } from '../../domain/agent-lifecycle.ts'
import { projectFolder } from '../../domain/workspaces.ts'
import { isLeftInHermes, isRemovedAgent } from '../../engines/engine-of.ts'
import { withKeyedLock } from '../../keyed-lock.ts'
import type { CodeFolders } from '../folders.ts'
import { copyOf } from './clean-copy.ts'
import { forgetAddresses } from './known-addresses.ts'

// Score's copies for push and pull go with the project or agent they were made for (RT.U4-9): they hold all its commits.

/** One use of a copy at a time. */
export const inCopyOf = <T>(key: string, work: () => Promise<T>): Promise<T> =>
  withKeyedLock(`code-remote:${key}`, work)

/** Before the copy is made, so that none is ever without the name of who it is for. */
export function noteCopy(db: ScoreDb, key: string, ref: FolderRef): void {
  db.tx((sqlite) =>
    sqlite
      .prepare('INSERT INTO code_copies (folder, ref) VALUES (?, ?) ON CONFLICT DO NOTHING')
      .run(key, ref),
  )
}

/** Only when Score knows that it was removed: one that can't be reached right now stays. */
export function isGone(sqlite: DatabaseSync, ref: string): boolean {
  const id = ref.slice(ref.indexOf(':') + 1)
  if (ref.startsWith('project:')) return projectFolder(sqlite, id) === null
  return (
    isRemovedAgent(sqlite, id) ||
    isLeftInHermes(sqlite, id) ||
    lifecycleOf(sqlite, id)?.state === 'removed'
  )
}

/** Answers with how many went. A folder that anything on the team still has keeps its copy. */
export async function tidyCopies({
  db,
  home,
  folders,
}: {
  db: ScoreDb
  home: string
  folders: Pick<CodeFolders, 'sameFolder'>
}): Promise<number> {
  const keys = () =>
    db.read((sqlite) => {
      const known = new Map<string, boolean>()
      for (const row of sqlite.prepare('SELECT folder, ref FROM code_copies').all()) {
        const [key, ref] = [String(row['folder']), String(row['ref'])]
        known.set(key, (known.get(key) ?? true) && isGone(sqlite, ref))
      }
      return [...known].flatMap(([key, gone]) => (gone ? [key] : []))
    })
  let went = 0
  for (const key of keys())
    await inCopyOf(key, async () => {
      const others = await folders.sameFolder(key)
      const wanted = db.read((sqlite) => others.some((ref) => !isGone(sqlite, ref)))
      // Somebody may have come back while this waited.
      if (wanted || !keys().includes(key)) return
      await rm(copyOf(home, key), { recursive: true, force: true })
      db.tx((sqlite) => {
        // The person's yes to the address was for that folder too.
        forgetAddresses(sqlite, key)
        sqlite.prepare('DELETE FROM code_copies WHERE folder = ?').run(key)
      })
      went += 1
    })
  return went
}
