import { createHash } from 'node:crypto'
import { constants as C } from 'node:fs'
import { cp, lstat, mkdir, open, rename, rmdir, writeFile } from 'node:fs/promises'
import { IGNORE_MAX_BYTES } from '../../workspace/ignore-rules.ts'
import { readBytes } from '../../workspace/workspace-fs.ts'
import { LIST, type FileMode, type FolderLook } from './look-folder.ts'

// The two steps in which a first version gets into the person's folder (decision 258): lines at the end of the ignore list, and the
// whole repository at once. `base`: the folder, held open. Each answers false when something is there by now that wasn't.

const codeOf = (error: unknown) => (error as { code?: string }).code ?? ''

export interface ListStep {
  /** All of the list as it will be. */
  text: Buffer
  mode: FileMode
  write(): Promise<boolean>
}
/** Null: the list is another one than was looked at. */
export async function listStep(
  base: string,
  { add, before }: NonNullable<FolderLook['ignore']>,
): Promise<ListStep | null> {
  const at = `${base}/${LIST}`
  const now = async () => {
    const found = await lstat(at).catch((error: unknown) => {
      if (codeOf(error) === 'ENOENT') return null
      throw error
    })
    if (!found) return null
    return { mode: found.mode, bytes: await readBytes(at, IGNORE_MAX_BYTES).catch(() => null) }
  }
  const old = await now()
  if (before === null) {
    if (old) return null
  } else if (!old?.bytes || createHash('sha256').update(old.bytes).digest('hex') !== before)
    return null
  const text = Buffer.concat([old?.bytes ?? Buffer.alloc(0), Buffer.from(add)])
  const isAsLast = async () => {
    const found = await now()
    return old === null ? found === null : (found?.bytes?.equals(old.bytes!) ?? false)
  }
  return {
    text,
    mode: old && old.mode & 0o100 ? '100755' : '100644',
    async write() {
      if (!(await isAsLast())) return false
      // At its end, whoever writes in it as well: no byte of theirs is ever written again.
      const how = old === null ? C.O_CREAT | C.O_EXCL : C.O_APPEND
      try {
        const file = await open(at, C.O_WRONLY | how | C.O_NOFOLLOW | C.O_NONBLOCK, 0o644)
        await file.write(Buffer.from(add)).finally(() => file.close())
      } catch (error) {
        if (['EEXIST', 'ENOENT', 'ELOOP'].includes(codeOf(error))) return false
        throw error
      }
      return (await now())?.bytes?.equals(text) ?? false
    },
  }
}

/** Whether anything has the name `.git` there. */
export const hasGitName = async (base: string): Promise<boolean> =>
  lstat(`${base}/.git`).then(
    () => true,
    () => false,
  )

const TAKEN = ['EEXIST', 'ENOTEMPTY', 'ENOTDIR', 'ENOENT']
/** `false`: something else has the place. `far`: it lies on another disk, so there is no such step. */
async function moveIn(base: string, made: string, wasEmpty: boolean): Promise<boolean | 'far'> {
  const git = `${base}/.git`
  let isMine = false
  try {
    if (wasEmpty) await rmdir(git)
    // An empty folder is claimed first: this fails when anything has the name.
    await mkdir(git)
    isMine = true
    // Over a folder with anything in it this fails, so what somebody put there since stays.
    await rename(made, git)
    return true
  } catch (error) {
    // It takes away an empty folder and nothing else.
    if (isMine) await rmdir(git).catch(() => undefined)
    if (codeOf(error) === 'EXDEV') return 'far'
    if (TAKEN.includes(codeOf(error))) return false
    throw error
  }
}
/**
 * The whole repository in one step, and only where none is. `beside`: makes a new folder on the same disk as the person's, for when
 * the disk isn't the one of `made`. What lies in it says itself that Git ignores it, so nobody's `git add` takes it.
 */
export async function putGit(
  base: string,
  made: string,
  wasEmpty: boolean,
  beside: () => Promise<string>,
): Promise<boolean> {
  const done = await moveIn(base, made, wasEmpty)
  if (done !== 'far') return done
  const near = await beside()
  await writeFile(`${near}/.gitignore`, '*\n')
  await cp(made, `${near}/git`, { recursive: true })
  const again = await moveIn(base, `${near}/git`, false)
  if (again === 'far') throw new Error('No folder on the same disk')
  return again
}
