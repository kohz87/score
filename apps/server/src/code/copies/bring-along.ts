import { constants as C } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import path from 'node:path'
import { assertAllowedSegments } from '../../workspace/policy.ts'
import { WorkspaceAccess, type DirHandle } from '../../workspace/workspace-access.ts'
import type { ProjectLook } from './work-copies.ts'

// Files that Git doesn't know and that the person ticked: Score puts them into the goal's copy (decision 241). Only single files
// that a coding program reads by itself, never one with keys, and never through a link.

const MOST_BYTES = 1024 * 1024
/** Offered at most. */
export const BRING_MAX = 50

const allowed = (name: string): boolean => {
  try {
    assertAllowedSegments(name.split('/'), 'read')
    return !/(?:^|\/)\.git(?:\/|$)|(?:^|\/)\.gitmodules$|[\n\r\\]/.test(name)
  } catch {
    return false
  }
}
/** Their names in the project. What lies above it, Git's own and what the program remembers can't come along. */
export function bringable({ source, leftOut }: Pick<ProjectLook, 'source' | 'leftOut'>): string[] {
  return leftOut
    .filter(({ where }) => where === 'project')
    .map((one) => path.relative(source, one.path))
    .filter(allowed)
    .slice(0, BRING_MAX)
}

async function readFrom(source: WorkspaceAccess, name: string): Promise<Buffer> {
  const parts = name.split('/')
  const folder = await source.strictParent(parts.slice(0, -1))
  try {
    const file = await open(
      `${folder.base}/${parts.at(-1)}`,
      C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK,
    )
    try {
      const found = await file.stat()
      if (!found.isFile() || found.size > MOST_BYTES) throw new Error('This isn’t a small file.')
      const held = Buffer.alloc(MOST_BYTES + 1)
      let size = 0
      for (;;) {
        const { bytesRead } = await file.read(held, size, held.length - size, size)
        size += bytesRead
        if (bytesRead === 0 || size > MOST_BYTES) break
      }
      if (size > MOST_BYTES) throw new Error('This isn’t a small file.')
      return held.subarray(0, size)
    } finally {
      await file.close()
    }
  } finally {
    await folder.close()
  }
}
async function writeTo(folder: DirHandle, name: string, text: Buffer | string, flags: number) {
  let file: FileHandle | undefined
  try {
    file = await open(
      `${folder.base}/${name}`,
      C.O_WRONLY | C.O_CREAT | C.O_NOFOLLOW | flags,
      0o600,
    )
    await file.writeFile(text)
  } finally {
    await file?.close()
  }
}
/** A name as Git's list of ignored files takes it: this one file and no other. */
const pattern = (name: string) => `/${name.replace(/[*?[\]!# ]/g, (sign) => `\\${sign}`)}`

/** Those that didn't come. Before any file is there Git is told not to commit it, so that none is ever committed. */
export async function bringAlong(
  source: string,
  copy: string,
  names: readonly string[],
): Promise<string[]> {
  const wanted = names.filter(allowed)
  const missed = names.filter((name) => !allowed(name))
  if (wanted.length === 0) return missed
  const [from, to] = [new WorkspaceAccess(source, []), new WorkspaceAccess(copy, [])]
  const info = await to.madeParent(['.git', 'info'], () => undefined)
  try {
    const lines = `\n${wanted.map(pattern).join('\n')}\n`
    await writeTo(info, 'exclude', lines, C.O_APPEND)
  } finally {
    await info.close()
  }
  for (const name of wanted)
    try {
      const text = await readFrom(from, name)
      const parts = name.split('/')
      const folder = await to.madeParent(parts.slice(0, -1), () => undefined)
      try {
        // One that the branch has, or that an earlier goal brought, stays as it is there.
        await writeTo(folder, parts.at(-1)!, text, C.O_EXCL)
      } finally {
        await folder.close()
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') missed.push(name)
    }
  return missed
}
