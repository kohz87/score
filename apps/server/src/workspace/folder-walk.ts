import fs from 'node:fs/promises'
import path from 'node:path'
import { IGNORE_MAX_BYTES, ignoreRules, isIgnored, type IgnoreChain } from './ignore-rules.ts'
import { isGitName } from './policy.ts'
import type { DirHandle, WorkspaceAccess } from './workspace-access.ts'
import { isBlockedEntry } from './workspace-content.ts'
import { readBytes } from './workspace-fs.ts'

// Every ordinary file of a folder that a person can open here (RT.U4-13): what the tree leaves out isn't there either, no link
// is followed, and what Git ignores is left out. From the top down, so that a limit leaves out the deepest.

export interface WalkLimits {
  /** Files and folders looked at. */
  entries: number
  /** Folders inside each other. */
  depth: number
  ms: number
}
export type WalkCut = 'entries' | 'depth' | 'time'
const PATH_MAX = 4096
const LEFT_OUT = new Set(['node_modules'])

/** `each` gets the files of one folder while it is held open, and says whether to go on. */
export async function walkFiles(
  access: WorkspaceAccess,
  limits: WalkLimits,
  signal: AbortSignal,
  each: (dir: DirHandle, folder: string, names: readonly string[]) => Promise<boolean>,
): Promise<{ cut: WalkCut | null }> {
  const until = performance.now() + limits.ms
  let left = limits.entries
  let level: { segments: string[]; chain: IgnoreChain }[] = [{ segments: [], chain: [] }]
  for (let depth = 0; level.length > 0; depth += 1) {
    if (depth === limits.depth) return { cut: 'depth' }
    const next: typeof level = []
    for (const { segments, chain } of level) {
      if (signal.aborted) return { cut: null }
      if (performance.now() > until) return { cut: 'time' }
      const dir = await openPlain(access, segments)
      if (!dir) continue
      try {
        const files: string[] = []
        const folders: string[] = []
        let whole = true
        for await (const entry of await fs.opendir(dir.base, { bufferSize: 512 })) {
          if (left === 0) {
            whole = false
            break
          }
          left -= 1
          const { name } = entry
          if (isBlockedEntry(name) || isGitName(name) || LEFT_OUT.has(name)) continue
          // A name that isn't UTF-8 can't be asked for.
          if (name.includes('\uFFFD') && !(await fs.lstat(`${dir.base}/${name}`).catch(() => null)))
            continue
          if (entry.isDirectory()) folders.push(name)
          else if (entry.isFile()) files.push(name)
        }
        const rules = files.includes('.gitignore') ? await rulesIn(dir) : []
        const own = rules.length > 0 ? [...chain, { above: segments.length, rules }] : chain
        const shown = async (names: string[], isFolder: boolean) => {
          const some: string[] = []
          for (const [at, name] of names.sort().entries()) {
            if (at % 64 === 63 && (signal.aborted || performance.now() > until)) return some
            if ([...segments, name].join('/').length > PATH_MAX) continue
            if (!isIgnored(own, [...segments, name], isFolder)) some.push(name)
          }
          return some
        }
        for (const name of await shown(folders, true))
          next.push({ segments: [...segments, name], chain: own })
        const names = await shown(files, false)
        if (performance.now() > until) return { cut: 'time' }
        if (names.length > 0 && !(await each(dir, segments.join('/'), names))) return { cut: null }
        if (!whole) return { cut: 'entries' }
      } finally {
        await dir.close()
      }
    }
    level = next
  }
  return { cut: null }
}

/** The folder itself: gone, forbidden or a link by now, it isn't looked into. */
async function openPlain(access: WorkspaceAccess, segments: string[]): Promise<DirHandle | null> {
  try {
    const real = await access.resolveForRead(segments, 'list')
    return real === path.join(access.root, ...segments) ? await access.acquireDir(real) : null
  } catch (error) {
    // The folder that was asked for has to be there.
    if (segments.length === 0) throw error
    return null
  }
}

async function rulesIn(dir: DirHandle) {
  const bytes = await readBytes(`${dir.base}/.gitignore`, 4 * IGNORE_MAX_BYTES).catch(() => null)
  return bytes ? ignoreRules(bytes.toString('utf8')) : []
}
