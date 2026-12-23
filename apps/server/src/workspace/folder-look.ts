import fs from 'node:fs/promises'
import path from 'node:path'
import { isGitName } from './policy.ts'
import { WorkspaceAccess } from './workspace-access.ts'
import { isBlockedEntry } from './workspace-content.ts'

// Which files are in a folder now, and what is different between two looks (RT.U1-22). Only names, sizes and times are
// read. The time of the last change (`ctime`) is the kernel's own: a program can set the other times back, not this one.

export interface LookLimits {
  /** Files and folders looked at. */
  entries: number
  /** Folders inside each other. */
  depth: number
  ms: number
}
export const LOOK_LIMITS: LookLimits = { entries: 20_000, depth: 24, ms: 1500 }

interface Seen {
  /** What changes whenever the file does. */
  mark: string
  changedNs: bigint
}
export interface Look {
  files: Map<string, Seen>
  /** The folders that are there; '' is the folder itself. */
  folders: Set<string>
  /** Those of them that were read to the end. */
  read: Set<string>
}
/** Whether nothing was left out, but for what is skipped on purpose. */
export const isWhole = ({ folders, read }: Look): boolean => folders.size === read.size

/** Looked at together. */
const TOGETHER = 32
const SKIPPED = new Set(['node_modules'])
const isSkipped = (name: string) => SKIPPED.has(name) || isGitName(name) || isBlockedEntry(name)
const within = (folder: string, name: string) => (folder === '' ? name : `${folder}/${name}`)
const isMissing = (error: unknown) =>
  ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')

/**
 * Looks from the top down, so that a limit leaves out the deepest. Never throws: what can't be read is a folder that is
 * there and wasn't read. A link is neither a file nor followed, also when it takes a folder's place meanwhile.
 */
export async function lookAt(root: string, limits: LookLimits = LOOK_LIMITS): Promise<Look> {
  const look: Look = { files: new Map(), folders: new Set(['']), read: new Set() }
  const access = new WorkspaceAccess(root, [])
  const until = performance.now() + limits.ms
  let left = limits.entries
  let level = ['']
  for (let depth = 0; level.length > 0 && depth < limits.depth; depth += 1) {
    const next: string[] = []
    for (const folder of level) {
      if (left <= 0 || performance.now() > until) return look
      let dir
      try {
        dir = await access.acquireDir(path.join(root, folder))
      } catch {
        // Gone, a link by now, or not to be read: the difference is seen by who compares.
        if (folder !== '' && (await isGone(path.join(root, folder)))) look.folders.delete(folder)
        continue
      }
      try {
        const { names, all } = await namesIn(dir.base, left)
        let whole = all
        for (let at = 0; at < names.length; at += TOGETHER) {
          if (performance.now() > until) {
            whole = false
            break
          }
          const some = names.slice(at, at + TOGETHER)
          left -= some.length
          await Promise.all(
            some.map(async (name) => {
              try {
                const st = await fs.lstat(`${dir.base}/${name}`, { bigint: true })
                const own = within(folder, name)
                if (st.isDirectory()) {
                  look.folders.add(own)
                  next.push(own)
                } else if (st.isFile())
                  look.files.set(own, {
                    mark: `${st.ino} ${st.size} ${st.mtimeNs} ${st.ctimeNs}`,
                    changedNs: st.ctimeNs,
                  })
              } catch (error) {
                if (!isMissing(error)) whole = false
              }
            }),
          )
        }
        if (whole) look.read.add(folder)
      } catch {
        // Not read to the end.
      } finally {
        await dir.close()
      }
    }
    level = next.sort()
  }
  return look
}

/** The names in a folder, at most `limit`: one with a million of them isn't read to its end. */
async function namesIn(folder: string, limit: number): Promise<{ names: string[]; all: boolean }> {
  const names: string[] = []
  for await (const { name } of await fs.opendir(folder, { bufferSize: 512 })) {
    if (isSkipped(name)) continue
    if (names.length === limit) return { names, all: false }
    names.push(name)
  }
  return { names: names.sort(), all: true }
}

async function isGone(folder: string): Promise<boolean> {
  try {
    return !(await fs.lstat(folder)).isDirectory()
  } catch (error) {
    return isMissing(error)
  }
}

export type Difference = 'made' | 'changed' | 'removed'

/** Whether this look would have seen the file if it had been there. */
export function wouldSee({ folders, read }: Look, file: string): boolean {
  for (let folder = file; folder !== '';) {
    const cut = folder.lastIndexOf('/')
    folder = cut < 0 ? '' : folder.slice(0, cut)
    if (read.has(folder)) return true
    if (folders.has(folder)) return false
  }
  return false
}

/**
 * What is different after than before. Where the first look didn't get to, a file counts as changed when the kernel says
 * that it was changed since `startedNs`; where the second one didn't, nothing is said to be removed.
 */
export function differences(before: Look, after: Look, startedNs: bigint): Map<string, Difference> {
  const found = new Map<string, Difference>()
  for (const [file, { mark, changedNs }] of after.files) {
    const old = before.files.get(file)
    if (old) {
      if (old.mark !== mark) found.set(file, 'changed')
    } else if (wouldSee(before, file)) found.set(file, 'made')
    else if (changedNs >= startedNs) found.set(file, 'changed')
  }
  for (const file of before.files.keys())
    if (!after.files.has(file) && wouldSee(after, file)) found.set(file, 'removed')
  return found
}
