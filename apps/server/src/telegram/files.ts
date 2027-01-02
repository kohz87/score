import { isAbsolute } from 'node:path'
import { ownPath } from '../domain/exchanges/chat-files.ts'
import type { MediaStore } from '../media/store.ts'
import { redact, withoutKnownSecrets } from '../redact.ts'
import { foldersOf, type AgentWorkspaces } from '../workspace/agent-workspace.ts'
import type { Workspace } from '../workspace/workspace.ts'
import { UPLOAD_MAX } from './api.ts'
import type { OutBody } from './outbox.ts'

// The files of an answer (RT.U5-2, 4): read when they are sent, by the rules of the workspace and of uploads. What may not or
// can't go says so in one line.

type FileBody = Extract<OutBody, { kind: 'file' }>
export type ReadFile = (file: FileBody) => Promise<{ name: string; bytes: Buffer } | string>

const TYPES: Record<string, string> = {
  ...{ 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' },
}
/** In any file one of the keys Score knows; in a text also what the redactor takes for one, as everywhere in Score. */
export function holdsKey(bytes: Buffer): boolean {
  const raw = bytes.toString('latin1')
  if (withoutKnownSecrets(raw) !== raw) return true
  if (raw.includes('\0')) return false
  const text = bytes.toString('utf8')
  // Also line by line: in the whole, a line that ends with a colon hides the name of the key that stands under it.
  return redact(text) !== text || text.split('\n').some((line) => redact(line) !== line)
}

export function fileReader({
  media,
  workspaces,
  projects,
}: {
  media: Pick<MediaStore, 'read'>
  workspaces: AgentWorkspaces
  /** Whether a file of the project that a run worked in may go: to the person's own app, never through Telegram (decision 265). */
  projects: boolean
}): ReadFile {
  const bytesOf = async ({ from }: FileBody): Promise<Buffer | null> => {
    if ('mediaId' in from) return media.read(from.mediaId)?.bytes ?? null
    const folders = await foldersOf(workspaces, from.agentId)
    const open = async (workspace: Workspace, path: string) => {
      const read = await workspace.read(path, { download: true })
      return read.kind === 'download' ? read.bytes : null
    }
    // Where its turn worked. Null: nobody knows, or it isn't there any more.
    const at = from.folder
      ? await workspaces.openNamed(from.agentId, from.folder, from.path).catch(() => null)
      : undefined
    if (at !== undefined && !(at && folders.includes(at.root))) {
      const there = at && ownPath(from.path, [at.root])
      if (at && typeof there === 'object' && there) return projects ? open(at, there.path) : null
      // Only a full path can still be one of the agent's own folder.
      if (!isAbsolute(from.path)) return null
    }
    const own = ownPath(from.path, folders)
    return typeof own === 'string' ? null : open(await workspaces.open(from.agentId), own.path)
  }
  return async (file) => {
    const type = 'mediaId' in file.from ? media.read(file.from.mediaId)?.contentType : undefined
    const name = file.name.includes('.') || !type ? file.name : `${file.name}${TYPES[type] ?? ''}`
    const bytes = await bytesOf(file).catch(() => null)
    const shown = redact(name).slice(0, 200)
    if (!bytes || bytes.length === 0 || bytes.length > UPLOAD_MAX)
      return `The file “${shown}” is in Score.`
    if (holdsKey(bytes))
      return `The file “${shown}” holds something that looks like a key, so it stays in Score.`
    return { name: shown, bytes }
  }
}
