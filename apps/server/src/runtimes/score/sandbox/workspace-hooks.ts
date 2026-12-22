import { lstat } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Whether the workspace has a real `.git/hooks`, which is then shown read-only: a hook written there would run outside,
 * by the person's own git. A link is never shown. Throws when it can't tell.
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
