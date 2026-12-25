import { ownPath } from '../domain/exchanges/chat-files.ts'
import type { MediaStore } from '../media/store.ts'
import { redact, withoutKnownSecrets } from '../redact.ts'
import type { AgentWorkspaces } from '../workspace/agent-workspace.ts'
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
function holdsKey(bytes: Buffer): boolean {
  const raw = bytes.toString('latin1')
  if (withoutKnownSecrets(raw) !== raw) return true
  if (raw.includes('\0')) return false
  const text = bytes.toString('utf8')
  // Also line by line: in the whole, a line that ends with a colon hides the name of the key that stands under it.
  return redact(text) !== text || text.split('\n').some((line) => redact(line) !== line)
}

/** Where the agent's own files are, as they were written down and as they really are; empty when Score can't tell. */
export async function foldersOf(workspaces: AgentWorkspaces, agentId: string): Promise<string[]> {
  const info = await workspaces.info(agentId)
  if (!info.available) return []
  const folders = [info.root, info.cwd, workspaces.alias(agentId)]
  return folders.filter((one): one is string => one?.startsWith('/') === true)
}

export function fileReader({
  media,
  workspaces,
}: {
  media: Pick<MediaStore, 'read'>
  workspaces: AgentWorkspaces
}): ReadFile {
  const bytesOf = async ({ from }: FileBody): Promise<Buffer | null> => {
    if ('mediaId' in from) return media.read(from.mediaId)?.bytes ?? null
    const folders = await foldersOf(workspaces, from.agentId)
    const own = ownPath(from.path, folders)
    if (typeof own === 'string') return null
    const read = await (await workspaces.open(from.agentId)).read(own.path, { download: true })
    return read.kind === 'download' ? read.bytes : null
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
