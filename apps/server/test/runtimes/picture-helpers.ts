import type { Message } from '@score/contract'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { messageFromRow } from '../../src/domain/rooms.ts'
import {
  addAgent,
  app,
  calls,
  db,
  dir,
  makeRoom,
  request,
  roomId,
} from './coding-runtime-helpers.ts'

// Messages with pictures for a coding agent (decision 271).

export const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
export const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
export const picture = (text: string, head = PNG) => {
  const bytes = Buffer.concat([head, Buffer.from(text)])
  return { bytes, mediaId: app.media!.store(bytes).mediaId }
}
export type Attached = { mediaId: string; name?: string }
export async function send(text: string, attachments: Attached[], more: object = {}) {
  const sent = await request('POST', `/api/rooms/${roomId}/messages`, {
    ...{ text, attachments, to: ['coder'] },
    ...more,
  })
  expect(sent.statusCode, sent.body).toBe(200)
  return sent.json() as { message: Message; notices?: string[] }
}
export async function roomIn(folder: string | null, agent: Record<string, unknown> = {}) {
  await addAgent(agent)
  await makeRoom()
  if (folder !== null) await worksIn(folder)
}
export async function worksIn(name: string): Promise<string> {
  const path = join(dir, name)
  if (!existsSync(path)) mkdirSync(path)
  const { id } = (await request('POST', '/api/workspaces', { name, path })).json()
  await request('PUT', `/api/rooms/${roomId}/workspace`, { workspaceId: id })
  return path
}
/** The paths that a prompt names, in their order. */
export const toldIn = (prompt: string) =>
  [...prompt.matchAll(/^Attached picture: (.+)$/gm)].map((found) => found[1]!)
export const told = () => toldIn(calls().at(-1)!.prompt)
export const textOf = (message: Message | undefined) =>
  message?.parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).at(-1)
export const stored = (id: string) =>
  messageFromRow(db.sqlite.prepare('SELECT * FROM messages WHERE id = ?').get(id))
export const lose = (mediaId: string) => {
  const { sha256 } = app.media!.read(mediaId)!
  rmSync(join(app.media!.dir, sha256))
}
