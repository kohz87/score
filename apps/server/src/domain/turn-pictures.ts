import { lstatSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { MessagePart } from '@score/contract'
import { z } from 'zod'
import { codingFolderOf } from '../engines/engine-of.ts'
import { tellsOf, withFiles, type FileOfMessage } from './attachment-input.ts'
import { isTextType } from '../media/sniff.ts'
import { realOf } from '../runtimes/coding/asks/files.ts'
import { folderKey } from '../workspace/agent-workspace.ts'
import { turnFolder } from './turn-folder.ts'
import { ANSWERS } from './turn-messages.ts'

// The pictures of the person for Claude Code and Codex (decision 271). They are saved like documents before the turn is made
// (`http/rooms/attachments-for.ts`), and once more as it starts if they aren't where it works (`files-in-place.ts` there). The
// message keeps where, or why not. Here that is read again: what a turn was given.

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

type FilePart = Extract<MessagePart, { kind: 'image' | 'document' }>
type Copy = NonNullable<FilePart['saved']>[number]
/** A picture of the person, or a document that a turn gets as a file. */
export interface TurnFile extends FileOfMessage {
  mediaId: string
  /** Why the agent wasn't given it, where `path` (in full) is null. */
  why: string
}

const NOT_SAVED = 'Score couldn’t save it where the agent works. Attach it again'

/** A coding agent's turn as it starts. */
export interface StartingTurn {
  turnId: string
  agentId: string
  /** Where it works, as a real path. */
  folder: string
}

/** A text stands in the prompt itself. */
const isFile = (part: MessagePart): part is FilePart =>
  part.kind === 'image' || (part.kind === 'document' && !isTextType(part.contentType))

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
  /** In which folder it runs, as a real path; null before that. */
  work_copy: z.string().nullable(),
})
type Turn = Pick<z.infer<typeof TurnSchema>, 'agent_id' | 'room_id' | 'parent_message_id'>

/** Where a coding agent's turn will work, as a real path. */
export function folderNow(sqlite: DatabaseSync, turn: Turn): string | null {
  const { agent_id: agentId, room_id: roomId, parent_message_id: messageId } = turn
  const folder = turnFolder(sqlite, { agentId, roomId, messageId })
  if ('left' in folder) return null
  const path = folder.path ?? codingFolderOf(sqlite, agentId)
  return path === null ? null : realOf(path)
}

/** The person's files in the messages that a turn answers, in their order. */
function partsOf(sqlite: DatabaseSync, turnId: string) {
  const messages = sqlite
    .prepare(`SELECT m.id, m.parts ${ANSWERED} ORDER BY m.created_at, m.rowid`)
    .all(turnId)
  return messages.flatMap((message) => {
    const parts = JSON.parse(String(message['parts'])) as MessagePart[]
    const said = parts.find((part) => part.kind === 'text')?.text ?? ''
    const words = messages.length > 1 ? said : null
    return parts.filter(isFile).map((part) => ({ messageId: String(message['id']), words, part }))
  })
}

/** The files of the messages that a turn answers, in their order. */
export function turnFiles(sqlite: DatabaseSync, turnId: string): TurnFile[] {
  const row = sqlite.prepare('SELECT * FROM message_runs WHERE turn_id = ?').get(turnId)
  if (row === undefined) return []
  const turn = TurnSchema.parse(row)
  const files = partsOf(sqlite, turnId)
  if (files.length === 0) return []
  const folder = turn.work_copy ?? folderNow(sqlite, turn)
  return files.map(({ messageId, words, part }, at) => {
    const picture = part.kind === 'image'
    const copies = (part.saved ?? []).filter(({ agentId }) => agentId === turn.agent_id)
    // Of the last time it was tried.
    const missed = part.missed?.find(({ agentId }) => agentId === turn.agent_id)
    const path =
      folder === null || missed
        ? undefined
        : copies.map((copy) => fileIn(sqlite, copy, folder)).findLast((one) => one !== null)
    const [saved] = copies
    return {
      ...{ messageId, words, mediaId: part.mediaId, picture, path: path ?? null },
      name: picture
        ? (missed?.name ?? (saved ? basename(saved.path) : `picture ${at + 1}`))
        : part.name,
      why: missed?.why ?? NOT_SAVED,
    }
  })
}

/** Where a copy lies now, in whichever folder that Score knows; null: it is gone. */
function placeOf(sqlite: DatabaseSync, copy: Copy): string | null {
  const own = codingFolderOf(sqlite, copy.agentId)
  const known = sqlite
    .prepare('SELECT path FROM workspaces UNION SELECT root FROM work_copies')
    .all()
  for (const folder of [own, ...known.map((row) => String(row['path']))]) {
    const real = folder === null ? null : realOf(folder)
    const path = real === null ? null : fileIn(sqlite, copy, real)
    if (path !== null && isStill(path)) return path
  }
  return null
}

/**
 * For an agent that is no coding agent any more: with the documents that it had as one, for which its message was stored without a
 * word about them (AP-9), wherever they lie and also when none of its turns then ever began (AP-12). What the stored message tells
 * of already (`stored`, without the chat that stands around it in `input`) isn't told again: an engine of Score's own saves a
 * document elsewhere and says so there. Pictures go to its run.
 */
export function withEarlierFiles(
  sqlite: DatabaseSync,
  turn: Turn,
  input: string,
  stored = input,
): string {
  if (codingFolderOf(sqlite, turn.agent_id) === null) return input
  const row = sqlite
    .prepare(
      `SELECT turn_id FROM message_runs WHERE parent_message_id = ? AND agent_id = ?
       ORDER BY rowid DESC LIMIT 1`,
    )
    .get(turn.parent_message_id, turn.agent_id)
  if (row === undefined) return input
  const files = partsOf(sqlite, String(row['turn_id'])).flatMap(({ messageId, words, part }) => {
    if (part.kind === 'image') return []
    const copies = (part.saved ?? []).filter(({ agentId }) => agentId === turn.agent_id)
    const isMissed = part.missed?.some(({ agentId }) => agentId === turn.agent_id) === true
    const paths = copies.map(({ path }) => path)
    if (tellsOf(stored, part.name, paths) || (copies.length === 0 && !isMissed)) return []
    const path = copies.map((copy) => placeOf(sqlite, copy)).findLast((one) => one !== null) ?? null
    return [{ messageId, words, picture: false, name: part.name, path }]
  })
  return withFiles(input, files)
}

/** As it was put there: no link that somebody laid in its place since. */
export function isStill(path: string): boolean {
  try {
    return lstatSync(path).isFile() && realOf(path) === path
  } catch {
    return false
  }
}

export const isInPlace = ({ path }: Pick<TurnFile, 'path'>): boolean =>
  path !== null && isStill(path)

/** What the person reads under the reply; `''` when the agent has them all. */
export const notGiven = (files: readonly TurnFile[]): string =>
  files
    .filter(({ path }) => path === null)
    .map(
      ({ name, why, picture }) =>
        `The agent didn’t get the ${picture ? 'picture' : 'file'} “${name}”: ${why.replace(/\.$/, '')}.`,
    )
    .join(' ')

/** Null: the turn has something to answer. Else what the person is told instead of it: none of the pictures reached the agent. */
export function onlyMissed(sqlite: DatabaseSync, turnId: string): string | null {
  if (picturesSaidTo(sqlite, turnId) !== 'only') return null
  const files = turnFiles(sqlite, turnId)
  return files.some(({ path }) => path !== null)
    ? null
    : `${notGiven(files)} Your message has nothing else in it, so nothing was started.`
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
