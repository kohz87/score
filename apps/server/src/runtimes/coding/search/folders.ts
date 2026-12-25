import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, rmSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The empty folder of one search (RT.R3-30). It is where temporary files go and not in Score's home, because Codex tells the
// model where it works, and the home's path has the person's name in it.

/** Of this home alone, so that another Score on this computer keeps its own. */
const prefixOf = (home: string): string =>
  `score-search-${createHash('sha256').update(home).digest('hex').slice(0, 8)}-`

/** New, empty, and open to this user only. */
export const newSearchFolder = (home: string): Promise<string> =>
  mkdtemp(join(tmpdir(), prefixOf(home)))

/** One that can't be removed doesn't take the answer with it: the next start sweeps. */
export const removeSearchFolder = (folder: string): Promise<void> =>
  rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)

/** What a crash left. Only folders of this user: anybody can put a name into the shared folder. */
export function sweepSearchFolders(home: string): void {
  const [base, prefix] = [tmpdir(), prefixOf(home)]
  try {
    for (const name of readdirSync(base)) {
      if (!name.startsWith(prefix)) continue
      const folder = join(base, name)
      const found = lstatSync(folder, { throwIfNoEntry: false })
      if (found?.isDirectory() && found.uid === process.getuid?.())
        rmSync(folder, { recursive: true, force: true })
    }
  } catch {
    // Score starts all the same; the next start tries again.
  }
}
