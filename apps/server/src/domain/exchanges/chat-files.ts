import path from 'node:path'
import type { ChatFile, ChatResultsJob } from '@score/contract'
import { assertAllowedSegments, parseRelativePath } from '../../workspace/policy.ts'

// Which files of a job a person sees as files of the chat (RT.U1-18). Pure: what was recorded goes in, in any order, and
// each file comes out once.

/** A file as it was recorded: handed over in a message, or named by a step that wrote it. */
export type Made =
  | {
      source: 'handed'
      agentId: string
      at: string
      draftId: string
      document: { mediaId: string; name: string; size: number }
    }
  | { source: 'handed'; agentId: string; at: string; draftId: string; path: string }
  | {
      source: 'written'
      agentId: string
      at: string
      path: string
      /** What a command did to it; without this a tool or a message named the file. */
      command?: 'made' | 'changed' | 'removed'
    }

/** The folder an agent works in, as it was written down and as it really is; none when Score can't tell. */
export type Folders = ReadonlyMap<string, readonly string[]>

/** Files shown of one job: the newest. */
export const JOB_FILES = 500

/**
 * The path inside the agent's own folder: `outside` when it leads elsewhere or nobody can tell, `secret` for what the
 * workspace tree never lists either (`.env`, keys, inside `.git`).
 */
export function ownPath(
  recorded: string,
  folders: readonly string[],
): { path: string } | 'outside' | 'secret' {
  let relative = recorded.trim()
  if (path.posix.isAbsolute(relative)) {
    const clean = path.posix.normalize(relative)
    const root = folders.find((folder) => clean.startsWith(`${folder.replace(/\/+$/, '')}/`))
    if (root === undefined) return 'outside'
    relative = clean.slice(root.replace(/\/+$/, '').length + 1)
  }
  let segments: string[]
  try {
    segments = parseRelativePath(path.posix.normalize(relative))
  } catch {
    return 'outside'
  }
  if (segments.length === 0 || segments[0] === '~') return 'outside'
  try {
    assertAllowedSegments(segments, 'read')
  } catch {
    return 'secret'
  }
  return { path: segments.join('/') }
}

/**
 * The files of one job, newest first. A path is one file however often it was handed over or written: the newest hand-over
 * stands for it, else the newest write. An upload is a copy of its own.
 */
export function filesOf(
  made: readonly Made[],
  folders: Folders,
): Pick<ChatResultsJob, 'files' | 'more' | 'outside'> {
  const files = new Map<string, ChatFile>()
  /** What commands did to a file, and whether anything else is known of it. */
  const byCommands = new Map<string, { at: string; what: string }[] | null>()
  const outside = new Set<string>()
  for (const one of made) {
    let file: ChatFile
    if ('document' in one) {
      const { mediaId, name, size } = one.document
      file = {
        key: `document:${one.agentId}:${mediaId}:${name}`,
        ...{ source: one.source, agentId: one.agentId, name, draftId: one.draftId, size },
        ...{ fromCommand: false, removed: false },
        target: { kind: 'document', mediaId },
        at: one.at,
      }
    } else {
      const own = ownPath(one.path, folders.get(one.agentId) ?? [])
      if (own === 'secret') continue
      if (own === 'outside') {
        outside.add(`${one.agentId}:${one.path}`)
        continue
      }
      file = {
        key: `file:${one.agentId}/${own.path}`,
        ...{ source: one.source, agentId: one.agentId, name: path.posix.basename(own.path) },
        target: { kind: 'workspace', path: own.path },
        draftId: one.source === 'handed' ? one.draftId : null,
        ...{ size: null, fromCommand: false, removed: false },
        at: one.at,
      }
      const what = one.source === 'written' ? one.command : undefined
      const told = byCommands.get(file.key)
      if (what === undefined) byCommands.set(file.key, null)
      else if (told !== null) byCommands.set(file.key, [...(told ?? []), { at: one.at, what }])
      file.removed = what === 'removed'
    }
    const seen = files.get(file.key)
    if (!seen || newer(file, seen)) files.set(file.key, file)
  }
  for (const [key, told] of byCommands) {
    const file = files.get(key)
    if (!told || !file) continue
    file.fromCommand = true
    // A file that wasn't there before the chat's commands and isn't after them was only passing through.
    const first = told.toSorted(
      (a, b) => a.at.localeCompare(b.at) || ORDER[a.what]! - ORDER[b.what]!,
    )[0]!
    if (file.removed && first.what === 'made') files.delete(key)
  }
  const sorted = [...files.values()].sort(
    (a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key),
  )
  return {
    files: sorted.slice(0, JOB_FILES),
    more: sorted.length > JOB_FILES,
    outside: outside.size,
  }
}

const ORDER: Record<string, number> = { made: 0, changed: 1, removed: 2 }

function newer(one: ChatFile, other: ChatFile): boolean {
  if (one.source !== other.source) return one.source === 'handed'
  if (one.at !== other.at) return one.at > other.at
  // Two at the same moment: it is there.
  if (one.removed !== other.removed) return !one.removed
  return (one.draftId ?? '') > (other.draftId ?? '')
}
