import { constants as C } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import path from 'node:path'
import { WorkspaceAccess } from '../../workspace/workspace-access.ts'
import { canWrite, gitOf } from '../folders.ts'
import { isBare } from './look-folder.ts'

// What a folder has of Git, as a goal needs it (decision 258): one clear answer for each. Only names and two small files of `.git`
// are read, no link is followed, and Git isn't started.

/** `empty`: a repository in which nothing was ever saved. `cant`: Score can't set it up here; `why` says what the person can do. */
export type RepositoryState = { state: 'ready' | 'none' | 'empty' } | { state: 'cant'; why: string }
const cant = (why: string): RepositoryState => ({ state: 'cant', why })

/** As Git sees it: a `.git` with nothing of a repository in it is none. */
async function isRepository(git: string): Promise<boolean> {
  const found = await lstat(git).catch(() => null)
  if (!found?.isDirectory()) return found !== null
  return isBare(new Set(await readdir(git).catch(() => ['HEAD', 'objects', 'refs'])))
}
/** The nearest folder above that has a repository. */
async function repositoryAbove(root: string): Promise<string | null> {
  for (let folder = path.dirname(root); ; folder = path.dirname(folder)) {
    if (await isRepository(path.join(folder, '.git'))) return folder
    if (path.dirname(folder) === folder) return null
  }
}

export async function repositoryOf(root: string): Promise<RepositoryState> {
  const git = await gitOf(root)
  // With nothing at all in it, it is none to Git either.
  const isEmpty = async () => (await readdir(path.join(root, '.git')).catch(() => null))?.length === 0 // prettier-ignore
  if (git.state === 'ok' && !(await isEmpty())) return savedIn(root)
  if (git.state === 'linked')
    return cant(
      'This folder is only a part of a Git repository that lies in another place. Choose the folder of that repository itself.',
    )
  if (git.state === 'refused')
    return cant(git.reason ?? 'Score can’t read the Git repository of this folder.')
  if (isBare(new Set(await readdir(root).catch(() => []))))
    return cant(
      'This folder is the inside of a Git repository, without files to work on. Choose the folder that has the files.',
    )
  const above = await repositoryAbove(root)
  if (above !== null)
    return cant(
      `This folder lies inside another Git repository, ${above}, so it gets none of its own. Choose that folder, or move this one out of it.`,
    )
  if (!(await canWrite(root)))
    return cant('Score isn’t allowed to write in this folder, so it can’t set up Git here.')
  return { state: 'none' }
}

const SMALL = 4 * 1024 * 1024
const BROKEN =
  'The “.git” in this folder isn’t a whole Git repository. Look at it in your own terminal.'

/** Whether anything was ever saved in this repository. */
async function savedIn(root: string): Promise<RepositoryState> {
  const access = new WorkspaceAccess(path.join(root, '.git'), [])
  const read = async (name: string): Promise<string> => {
    const file = await open(path.join(root, '.git', name), C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK)
    try {
      const { size } = await file.stat()
      const length = Math.min(size, SMALL)
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, 0)
      return buffer.toString('utf8', 0, bytesRead)
    } finally {
      await file.close()
    }
  }
  /** Whether any file lies there, and so the name of a commit. */
  const hasNames = async (segments: string[]): Promise<boolean> => {
    if (segments.length > 20) return true
    const dir = await access.acquireDir(path.join(root, '.git', ...segments)).catch(() => null)
    if (dir === null) return false
    const entries = await readdir(dir.base, { withFileTypes: true }).finally(() => dir.close())
    if (entries.some((entry) => !entry.isDirectory())) return true
    for (const { name } of entries) if (await hasNames([...segments, name])) return true
    return false
  }
  const head = (await read('HEAD').catch(() => '')).trim()
  const branch = /^ref: refs\/heads\/(.+)$/.exec(head)?.[1]
  if (branch === undefined)
    return /^[0-9a-f]{40,64}$/.test(head) ? { state: 'ready' } : cant(BROKEN)
  const packed = await read('packed-refs').catch(() => '')
  if ((await hasNames(['refs', 'heads'])) || / refs\/heads\//.test(packed))
    return { state: 'ready' }
  if ((await hasNames(['refs'])) || / refs\//.test(packed))
    return cant(
      'This repository has commits, but no branch of its own yet. Switch to a branch in your own terminal first.',
    )
  if (branch !== 'main' && branch !== 'master')
    return cant(
      `Nothing is saved in this repository yet, and its first branch is “${branch}”. A goal begins from “main” or “master”, so rename it in your own terminal first.`,
    )
  if (!(await canWrite(root)))
    return cant('Score isn’t allowed to write in this folder, so it can’t save a first version.')
  return { state: 'empty' }
}
