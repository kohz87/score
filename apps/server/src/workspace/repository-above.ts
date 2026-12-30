import { lstat, readdir } from 'node:fs/promises'
import path from 'node:path'

// Whether a folder lies in a Git repository. Only names are read, and Git isn't started.

/** Whether these are the names inside a repository without files of its own. */
export const isBare = (names: ReadonlySet<string>): boolean =>
  ['HEAD', 'objects', 'refs'].every((name) => names.has(name))

/** As Git sees it: a `.git` with nothing of a repository in it is none. A worktree has a file there. */
async function isRepository(git: string): Promise<boolean> {
  const found = await lstat(git).catch(() => null)
  if (!found?.isDirectory()) return found !== null
  return isBare(new Set(await readdir(git).catch(() => ['HEAD', 'objects', 'refs'])))
}

/** The nearest folder that has a repository: this one, or one above it. */
export async function repositoryFrom(start: string): Promise<string | null> {
  for (let folder = start; ; folder = path.dirname(folder)) {
    if (await isRepository(path.join(folder, '.git'))) return folder
    if (path.dirname(folder) === folder) return null
  }
}
