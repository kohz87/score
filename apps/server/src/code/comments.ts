import { randomUUID } from 'node:crypto'
import type { CodeComment, CodeCommentPatch, CodeCommentRequest, FolderRef } from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import { PERSON } from '../domain/boards/apply.ts'
import { getSharedWorkspace } from '../domain/workspaces.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft, Ingest } from '../hub/ingest.ts'
import { parseRelativePath, WorkspaceError } from '../workspace/policy.ts'
import { commentWords } from './agent-words.ts'
import { anchorAt, linesOf, placeOf } from './comment-place.ts'
import {
  anchorOf,
  commentsOf,
  insertComment,
  isStored,
  markResolved,
  markSent,
  readComment,
  shownComments,
  withNewAnswers,
  type CommentRow,
  type Sent,
} from './comment-store.ts'
import { codeEvents, refsOf, storeCode } from './events.ts'
import { isClosed, type ClosedFolder, type CodeFolders, type OpenFiles } from './folders.ts'
import { followReplies, repliesTo, type Follower } from './replies.ts'
import { storeForAgent, teamToAsk } from './to-agent.ts'

// What a person writes on a line (RT.U4-6). It hangs on the text of the line; it goes to an agent once, as a message in its
// Direct chat; and the answer to that message comes to stand under the line.

export interface CodeCommentsDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit' | 'onCommitted'>
  folders: Pick<CodeFolders, 'openFiles' | 'sameFolder'>
  engines: Pick<EnginePort['engines'], 'listAgents' | 'offReason'>
  /** Starts the turns that wait (`RoutingDispatcher.kick`). */
  kick(this: void): void
  onError(this: void, error: unknown): void
}
export interface CodeComments extends Follower {
  /** `path` null: those of the whole folder. */
  list(ref: FolderRef, path: string | null): Promise<CodeComment[]>
  add(ref: FolderRef, request: CodeCommentRequest): Promise<CodeComment>
  patch(ref: FolderRef, id: string, patch: CodeCommentPatch): Promise<CodeComment>
}

const READ_TOGETHER = 8
const conflict = (message: string) => new HttpError(409, 'conflict', message)

export function opened<T extends object>(folder: T | ClosedFolder): T {
  if (isClosed(folder)) throw new HttpError(folder.status, folder.code, folder.reason)
  return folder
}

/** Of a path in a request: `a//b/./c` and `a/b/c` are one file. */
const plainPath = (path: string): string => parseRelativePath(path).join('/')

/** Null: it is gone, no text, too large, or not to be opened. */
async function readLines({ workspace }: OpenFiles, path: string): Promise<string[] | null> {
  try {
    const file = await workspace.read(path)
    return file.kind === 'text' ? linesOf(file.content) : null
  } catch (error) {
    if (error instanceof WorkspaceError) return null
    throw error
  }
}

export function createCodeComments(deps: CodeCommentsDeps): CodeComments {
  const { db, ingest, folders, kick, onError } = deps

  const open = async (ref: FolderRef) => opened(await folders.openFiles(ref))

  async function shown(ref: FolderRef, files: OpenFiles, rows: CommentRow[]) {
    const paths = [...new Set(rows.map(({ path }) => path))]
    const lines = new Map<string, string[] | null>()
    for (let from = 0; from < paths.length; from += READ_TOGETHER)
      await Promise.all(
        paths
          .slice(from, from + READ_TOGETHER)
          .map(async (path) => lines.set(path, await readLines(files, path))),
      )
    return db.read((sqlite) => shownComments(sqlite, rows, ref, lines))
  }
  async function shownNow(ref: FolderRef, files: OpenFiles, id: string): Promise<CodeComment> {
    const [comment] = await shown(ref, files, [found(files.key, id)])
    return comment!
  }
  function found(key: string, id: string): CommentRow {
    const row = db.read((sqlite) => readComment(sqlite, key, id))
    if (!row) throw new HttpError(404, 'not_found', 'Couldn’t find that comment.')
    return row
  }

  /** What sending needs beside the comment. `folder`: null when it is the agent's own. */
  async function readyToSend(agentId: string, refs: readonly FolderRef[], root: string) {
    const team = await teamToAsk(deps, agentId)
    const own = refs.includes(`agent:${agentId}`)
    const works =
      own ||
      db.read((sqlite) =>
        refs.some(
          (ref) =>
            ref.startsWith('project:') &&
            getSharedWorkspace(sqlite, ref.slice('project:'.length))?.agentIds.includes(agentId),
        ),
      )
    if (!works) throw conflict('This agent doesn’t work in this folder. Choose one that does.')
    return { team, folder: own ? null : root }
  }

  /** `write`: with the message that took it, or null for a note. All of it is stored, or nothing. */
  async function store(
    id: string,
    refs: readonly FolderRef[],
    message: { agentId: string; text: string; team: string[] } | null,
    write: (sqlite: Parameters<typeof markSent>[0], sent: Sent | null, now: string) => void,
  ): Promise<void> {
    const events = () => codeEvents('line-comment.upserted', id, refs)
    if (!message)
      return storeCode(ingest, (sqlite) => {
        write(sqlite, null, new Date().toISOString())
        return events()
      })
    const messageId = `code-comment:${id}`
    const { status } = await ingest.submit({
      ...{ source: 'rooms', identity: messageId },
      apply({ sqlite, now }) {
        const { roomId, drafts } = storeForAgent(sqlite, { ...message, messageId }, now)
        write(sqlite, { agentId: message.agentId, roomId, messageId }, now)
        return [...drafts, ...events()]
      },
    })
    if (status === 'duplicate') throw conflict(SENT)
    kick()
  }

  /** The answers that came to what the person sent. */
  async function look(): Promise<void> {
    for (const row of db.read(withNewAnswers)) {
      const refs = await refsOf(folders, { ref: row.ref, key: row.folder })
      await storeCode(ingest, (sqlite) => answersOf(sqlite, row, refs)).catch(onError)
    }
  }

  return {
    ...followReplies({ db, ingest, look, onError }),

    async list(ref, path) {
      const files = await open(ref)
      const only = path === null ? null : plainPath(path)
      return shown(
        ref,
        files,
        db.read((sqlite) => commentsOf(sqlite, files.key, only)),
      )
    },

    async add(ref, { path: sentPath, line, lineText, text, sendTo }) {
      const files = await open(ref)
      const path = plainPath(sentPath)
      // Here a refusal is told as it is.
      const file = await files.workspace.read(path)
      if (file.kind !== 'text') throw conflict('Only a line of a text file can have a comment.')
      const anchor = anchorAt(linesOf(file.content), line)
      if (anchor?.lineText !== lineText)
        throw conflict('This line isn’t what you saw any more. Look at the file again.')
      const refs = await refsOf(folders, { ref, key: files.key })
      const id = randomUUID()
      const to = sendTo === null ? null : await readyToSend(sendTo, refs, files.root)
      const words = { path, lineText, at: { place: 'here', line }, text } as const
      const message =
        to && sendTo !== null
          ? { agentId: sendTo, team: to.team, text: commentWords({ ...words, folder: to.folder }) }
          : null
      await store(id, refs, message, (sqlite, sent, at) =>
        insertComment(
          sqlite,
          { ref, key: files.key },
          { ...{ id, path, anchor, by: PERSON, text, at }, ...(sent && { sent }) },
        ),
      )
      return shownNow(ref, files, id)
    },

    async patch(ref, id, patch) {
      const files = await open(ref)
      const row = found(files.key, id)
      const refs = await refsOf(folders, { ref, key: files.key })
      if ('resolved' in patch) {
        await storeCode(ingest, (sqlite) => {
          const at = patch.resolved ? new Date().toISOString() : null
          return markResolved(sqlite, id, at) ? codeEvents('line-comment.upserted', id, refs) : []
        })
        return shownNow(ref, files, id)
      }
      if (row.message_id !== null) throw conflict(SENT)
      if (row.by_kind !== 'person') throw conflict('Only a comment of yours can be sent.')
      const { team, folder } = await readyToSend(patch.sendTo, refs, files.root)
      const at = placeOf(anchorOf(row), await readLines(files, row.path))
      const text = commentWords({
        path: row.path,
        lineText: row.line_text,
        at,
        folder,
        text: row.text,
      })
      await store(id, refs, { agentId: patch.sendTo, team, text }, (sqlite, sent) => {
        if (!sent || !markSent(sqlite, id, sent)) throw conflict(SENT)
      })
      return shownNow(ref, files, id)
    },
  }
}

const SENT = 'This comment was sent already. Its answer comes here, and into the chat.'

/** Under the line of the comment, wherever that is by now: with the comment's own texts it always stands where that stands. */
function answersOf(
  sqlite: Parameters<typeof markSent>[0],
  row: CommentRow,
  refs: readonly FolderRef[],
): DomainEventDraft[] {
  const [agentId, roomId] = [row.to_agent!, row.room_id!]
  return repliesTo(sqlite, row.message_id!, agentId).flatMap(
    ({ messageId, state, text, short }) => {
      if (state !== 'answered' || text === '' || isStored(sqlite, messageId)) return []
      const id = randomUUID()
      insertComment(
        sqlite,
        { ref: row.ref, key: row.folder },
        {
          ...{ id, path: row.path, anchor: anchorOf(row), by: { kind: 'agent', id: agentId } },
          ...{ text: short, at: new Date().toISOString(), answerTo: row.id },
          sent: { agentId, roomId, messageId },
        },
      )
      return codeEvents('line-comment.upserted', id, refs)
    },
  )
}
