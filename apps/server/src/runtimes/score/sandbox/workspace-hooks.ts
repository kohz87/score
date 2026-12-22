import { lstat } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Whether the workspace has a real `.git/hooks`, which is then covered by an empty read-only folder: a hook written there
 * would run outside, by the person's own git. Throws when it can't tell.
 */
export async function hasHooks(folder: string): Promise<boolean> {
  for (const path of [join(folder, '.git'), join(folder, '.git', 'hooks')])
    try {
      if (!(await lstat(path)).isDirectory()) return false
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return false
      throw error
    }
  return true
}
