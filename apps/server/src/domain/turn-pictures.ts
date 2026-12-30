import { lstatSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { MessagePart } from '@score/contract'
import { z } from 'zod'
import { codingFolderOf } from '../engines/engine-of.ts'
import { realOf } from '../runtimes/coding/asks/files.ts'
import { folderKey } from '../workspace/agent-workspace.ts'
import { turnFolder } from './turn-folder.ts'
import { ANSWERS } from './turn-messages.ts'

// The pictures of the person for Claude Code and Codex (decision 271). They are saved like documents before the turn is made
// (`http/rooms/attachments-for.ts`), and the message keeps where, or why not. Here that is read again: what a turn was given.

const PartsSchema = z
  .string()
  .transform((value) => JSON.parse(value) as unknown)
  .pipe(z.array(z.looseObject({ kind: z.string(), text: z.string().optional() })))

/** The person's messages that a turn answers. */
const ANSWERED = `FROM message_runs r JOIN messages m ON ${ANSWERS('r', 'm.id')}
  WHERE r.turn_id = ? AND r.hop = 0 AND r.purpose IS NULL AND m.author_kind = 'you' AND m.deleted_at IS NULL`

/** Whether the person's messages that a turn answers came with pictures, and with nothing else. */
export function picturesSaidTo(sqlite: DatabaseSync, turnId: string): 'none' | 'some' | 'only' {
  const parts = sqlite
    .prepare(`SELECT m.parts ${ANSWERED}`)
    .all(turnId)
    .flatMap((row) => PartsSchema.parse(row['parts']))
  if (!parts.some(({ kind }) => kind === 'image')) return 'none'
  return parts.every(({ kind, text }) => kind === 'image' || (kind === 'text' && !text?.trim()))
    ? 'only'
    : 'some'
}

type ImagePart = Extract<MessagePart, { kind: 'image' }>
type Copy = NonNullable<ImagePart['saved']>[number]
export interface TurnPicture {
  messageId: string
  mediaId: string
  name: string
  /** Its file, in full. Null: the agent wasn't given it, and `why`. */
  path: string | null
  why: string
}

const NOT_SAVED = 'Score hasn’t saved it for this agent. Attach it again'
const ELSEWHERE = 'it is in the folder where the agent worked before. Attach it again'
const GONE = 'its file isn’t there any more'

/** The file of a copy when it lies in this folder (a real path). */
function fileIn(sqlite: DatabaseSync, copy: Copy, folder: string): string | null {
  const own = copy.folder === undefined ? codingFolderOf(sqlite, copy.agentId) : null
  const isHere = own === null ? copy.folder === folderKey(folder) : realOf(own) === folder
  return isHere ? join(folder, copy.path) : null
}

const TurnSchema = z.object({
  agent_id: z.string(),
  room_id: z.string(),
  parent_message_id: z.string(),
  work_copy: z.string().nullable(),
})
type Turn = Pick<z.infer<typeof TurnSchema>, 'agent_id' | 'room_id' | 'parent_message_id'>

/** Where a coding agent's turn will work, as a real path. */
function folderNow(sqlite: DatabaseSync, turn: Turn): string | null {
  const { agent_id: agentId, room_id: roomId, parent_message_id: messageId } = turn
  const folder = turnFolder(sqlite, { agentId, roomId, messageId })
  if ('left' in folder) return null
  const path = folder.path ?? codingFolderOf(sqlite, agentId)
  return path === null ? null : realOf(path)
}

/** `again`: for a further try of the turn, which works where its chat works now. */
export function turnPictures(
  sqlite: DatabaseSync,
  turnId: string,
  { again = false } = {},
): TurnPicture[] {
  const row = sqlite.prepare('SELECT * FROM message_runs WHERE turn_id = ?').get(turnId)
  if (row === undefined) return []
  const turn = TurnSchema.parse(row)
  const rows = sqlite.prepare(`SELECT m.id, m.parts ${ANSWERED} ORDER BY m.created_at, m.rowid`)
  const images = rows
    .all(turnId)
    .flatMap((message) =>
      (JSON.parse(String(message['parts'])) as MessagePart[]).flatMap((part) =>
        part.kind === 'image' ? [{ messageId: String(message['id']), part }] : [],
      ),
    )
  if (images.length === 0) return []
  const folder = (again ? null : turn.work_copy) ?? folderNow(sqlite, turn)
  return images.map(({ messageId, part }, at) => {
    const copies = (part.saved ?? []).filter(({ agentId }) => agentId === turn.agent_id)
    const missed = part.missed?.find(({ agentId }) => agentId === turn.agent_id)
    const path =
      folder === null
        ? undefined
        : copies.map((copy) => fileIn(sqlite, copy, folder)).find((one) => one !== null)
    const saved = copies[0]
    return {
      ...{ messageId, mediaId: part.mediaId, path: path ?? null },
      name: missed?.name ?? (saved ? basename(saved.path) : `picture ${at + 1}`),
      why: missed?.why ?? (saved ? ELSEWHERE : NOT_SAVED),
    }
  })
}

/** As it was put there: no link that somebody laid in its place since. */
export function isStill(path: string): boolean {
  try {
    return lstatSync(path).isFile() && realOf(path) === path
  } catch {
    return false
  }
}

/** Which of these the agent has, and which not, with those whose file is gone. */
export function sortOut(pictures: readonly TurnPicture[]) {
  const all = pictures.map((one) =>
    one.path === null || isStill(one.path) ? one : { ...one, path: null, why: GONE },
  )
  return {
    files: all.flatMap(({ path }) => (path === null ? [] : [path])),
    missed: all.filter(({ path }) => path === null),
  }
}

/** What the person reads under the reply; `''` when the agent has them all. */
export const notGiven = (pictures: readonly Pick<TurnPicture, 'name' | 'why'>[]): string =>
  pictures
    .map(
      ({ name, why }) => `The agent didn’t get the picture “${name}”: ${why.replace(/\.$/, '')}.`,
    )
    .join(' ')

/** Null: the turn has something to answer. Else what the person is told instead of it: none of the pictures reached the agent. */
export function onlyMissed(sqlite: DatabaseSync, turnId: string): string | null {
  if (picturesSaidTo(sqlite, turnId) !== 'only') return null
  const { files, missed } = sortOut(turnPictures(sqlite, turnId))
  return files.length > 0
    ? null
    : `${notGiven(missed)} Your message has nothing else in it, so nothing was started.`
}

/**
 * Said behind an earlier message in what a coding agent is told of its chat: which pictures it came with, and where they are when a
 * copy lies in the folder of this turn, whoever it was saved for.
 */
export function earlierPictures(
  sqlite: DatabaseSync,
  turn: Turn,
): (parts: readonly MessagePart[]) => string {
  let folder: string | null | undefined
  return (parts) => {
    const images = parts.filter((part) => part.kind === 'image')
    if (images.length === 0) return ''
    folder ??= folderNow(sqlite, turn)
    const files = images.flatMap(({ saved = [] }) => {
      const paths = folder == null ? [] : saved.map((copy) => fileIn(sqlite, copy, folder!))
      const file = paths.find((path) => path !== null && isStill(path))
      return file ? [file] : []
    })
    const rest = images.length - files.length
    const said = [
      ...(files.length > 0 ? [`pictures in ${files.join(', ')}`] : []),
      ...(rest > 0
        ? [
            `${rest === 1 ? 'a picture' : `${rest} pictures`} that you don’t have: the person can attach it again`,
          ]
        : []),
    ]
    return ` (came with ${said.join(', and ')})`
  }
}
