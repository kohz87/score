import { randomUUID } from 'node:crypto'
import type { CodeReview, CodeReviewRequest, FolderRef } from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import { attachmentNote } from '../domain/attachment-input.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft, Ingest } from '../hub/ingest.ts'
import type { MediaStore } from '../media/store.ts'
import type { AgentWorkspaces } from '../workspace/agent-workspace.ts'
import { restWords, reviewWords } from './agent-words.ts'
import { anchorAt, linesOf } from './comment-place.ts'
import { insertComment } from './comment-store.ts'
import { opened } from './comments.ts'
import { codeEvents, refsOf, storeCode } from './events.ts'
import { findingsIn, type Finding } from './findings.ts'
import { isClosed, type CodeFolders, type OpenFolder } from './folders.ts'
import { pathIn } from './presence.ts'
import { followReplies, repliesTo, shortAnswer, type Follower } from './replies.ts'
import { DIFF_NAME, packed, type ReviewChange } from './review-diff.ts'
import {
  insertReview,
  isAsked,
  markReview,
  notAnswered,
  reviewsOf,
  type ReviewRow,
} from './review-store.ts'
import { storeForAgent, teamToAsk } from './to-agent.ts'

// "Ask reviewer" (RT.U4-6): a review is a message in the reviewer's Direct chat, with the changes attached. Its state is that of
// the run which the message started. What the answer says about a line comes to stand at that line; the answer itself stays in
// the chat, whole.

/** What a review needs of Git. It runs in the box, like all of Git. */
export interface ReviewGit {
  /** The newest commit of a branch; null when there is no such branch. */
  tip(folder: OpenFolder, branch: string): Promise<string | null>
  /** What `commitId` changed since it left `base`. Null: there is no such branch, or the two have nothing in common. */
  changes(folder: OpenFolder, base: string, commitId: string): Promise<ReviewChange[] | null>
  /** The texts of those of the files that this commit has. */
  filesAt(
    folder: OpenFolder,
    commitId: string,
    paths: readonly string[],
  ): Promise<ReadonlyMap<string, string>>
}

export interface CodeReviewsDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit' | 'onCommitted'>
  folders: Pick<CodeFolders, 'openFiles' | 'openFolder' | 'sameFolder'>
  engines: Pick<EnginePort['engines'], 'listAgents' | 'offReason'>
  agents: Pick<AgentWorkspaces, 'alias'>
  media: Pick<MediaStore, 'store' | 'retain'>
  git: ReviewGit
  /** Starts the turns that wait (`RoutingDispatcher.kick`). */
  kick(this: void): void
  onError(this: void, error: unknown): void
}
export interface CodeReviews extends Follower {
  list(ref: FolderRef): Promise<CodeReview[]>
  ask(ref: FolderRef, request: CodeReviewRequest): Promise<CodeReview>
}

const conflict = (message: string) => new HttpError(409, 'conflict', message)
const folderEvents = (refs: readonly FolderRef[]): DomainEventDraft[] =>
  refs.map((folder) => ({ type: 'code.folder.changed' as const, data: { folder } }))

export function createCodeReviews(deps: CodeReviewsDeps): CodeReviews {
  const { db, ingest, folders, agents, media, git, kick, onError } = deps
  let closing = false

  async function withGit(ref: FolderRef): Promise<OpenFolder> {
    const folder = opened(await folders.openFolder(ref))
    if (folder.git.state !== 'ok') throw conflict(folder.git.reason)
    if (folder.box.state !== 'ready') throw conflict(folder.box.reason)
    return folder
  }

  /** The changes a reviewer is to see; a refusal when there is nothing to review or it isn't what the person saw. */
  async function changesOf(folder: OpenFolder, { branch, base, commitId }: CodeReviewRequest) {
    const tip = await git.tip(folder, branch)
    if (tip === null) throw conflict('Couldn’t find that branch.')
    if (tip !== commitId)
      throw conflict('This branch has newer commits than you saw. Look at it again.')
    const changes = await git.changes(folder, base, commitId)
    if (changes === null) throw conflict('Couldn’t compare these two branches.')
    if (changes.length === 0) throw conflict(`This branch has no changes against ${base}.`)
    return changes
  }

  /** Only what is at a line which that commit has: a finding about anything else stays in the chat. */
  async function placed(row: ReviewRow, findings: readonly Finding[]) {
    if (findings.length === 0) return []
    const folder = await folders.openFolder(row.ref)
    if (isClosed(folder) || folder.key !== row.folder) return []
    const alias = agents.alias(row.reviewer)
    const bases = alias === null ? [folder.root] : [alias, folder.root]
    const known = findings.flatMap(({ path: named, line, text }) => {
      const path = pathIn(named, bases)
      return path === null ? [] : [{ path, line, text }]
    })
    if (known.length === 0) return []
    const files = await git.filesAt(folder, row.commit_id, [...new Set(known.map((f) => f.path))])
    const lines = new Map([...files].map(([path, text]) => [path, linesOf(text)]))
    return known.flatMap(({ path, line, text }) => {
      const anchor = anchorAt(lines.get(path) ?? [], line)
      return anchor ? [{ path, anchor, text }] : []
    })
  }

  async function settle(row: ReviewRow): Promise<void> {
    const replies = db.read((sqlite) => repliesTo(sqlite, row.message_id!, row.reviewer))
    const answer = replies.find(({ state }) => state === 'answered')
    // Its chat was deleted, or the turn was called off.
    const state = (answer ?? replies.at(-1))?.state ?? 'failed'
    if (state === row.state) return
    const findings = answer
      ? await placed(row, findingsIn(answer.text)).catch((error: unknown) => {
          // Git was ended with Score: the next start looks at this answer again.
          if (closing) throw error
          onError(error)
          return []
        })
      : []
    const refs = await refsOf(folders, { ref: row.ref, key: row.folder })
    await storeCode(ingest, (sqlite) => {
      if (!markReview(sqlite, row.id, state)) return []
      const at = new Date().toISOString()
      const told = findings.flatMap(({ path, anchor, text }) => {
        const id = randomUUID()
        const by = { kind: 'agent' as const, id: row.reviewer }
        const comment = { id, path, anchor, by, text: shortAnswer(text), at, reviewId: row.id }
        insertComment(sqlite, { ref: row.ref, key: row.folder }, comment)
        return codeEvents('line-comment.upserted', id, refs)
      })
      return [...folderEvents(refs), ...told]
    })
  }

  async function look(): Promise<void> {
    for (const row of db.read(notAnswered)) await settle(row).catch(onError)
  }

  const follower = followReplies({ db, ingest, look, onError })
  return {
    idle: () => follower.idle(),
    close() {
      closing = true
      return follower.close()
    },

    async list(ref) {
      const { key } = opened(await folders.openFiles(ref))
      return db.read((sqlite) => reviewsOf(sqlite, key, ref))
    },

    async ask(ref, request) {
      const { branch, base, commitId, reviewer } = request
      const folder = await withGit(ref)
      const team = await teamToAsk(deps, reviewer)
      const changes = await changesOf(folder, request)
      const refs = await refsOf(folders, { ref, key: folder.key })
      const pack = packed(changes)
      if (pack.files.length === 0)
        throw conflict('Every changed file may hold secrets, so no agent is shown them.')

      const alias = refs.includes(`agent:${reviewer}`) ? agents.alias(reviewer) : null
      const text = reviewWords({
        ...{ branch, base, commitId, folder: alias ?? folder.root },
        ...{ files: pack.files, attached: pack.attached, left: pack.left, secret: pack.secret },
      })
      const file = pack.bytes && {
        ...media.store(pack.bytes, 'text/plain', DIFF_NAME),
        name: DIFF_NAME,
      }
      const at = new Date().toISOString()
      const { note } = await attachmentNote({
        agentId: reviewer,
        documents: file ? [{ ...file, load: () => pack.bytes! }] : [],
        references: [],
        day: at.slice(0, 10),
        // Only for what isn't text.
        workspace: () => Promise.reject(new Error('A diff is text.')),
      })

      const id = randomUUID()
      const messageId = `code-review:${id}`
      const row = { id, folder: folder.key, ref, branch, base, commit_id: commitId, reviewer, at }
      await ingest.submit({
        ...{ source: 'rooms', identity: messageId },
        apply({ sqlite, now }) {
          if (isAsked(sqlite, row)) throw conflict('This agent is reviewing it already.')
          if (file) media.retain(sqlite, [file.mediaId], now)
          const { roomId, drafts } = storeForAgent(
            sqlite,
            {
              ...{ messageId, agentId: reviewer, text, team },
              parts: file ? [{ kind: 'document', ...file }] : [],
              note: note + (pack.past.length > 0 ? restWords(pack.past) : ''),
            },
            now,
          )
          insertReview(sqlite, { ...row, room_id: roomId, message_id: messageId, state: 'asked' })
          return [...drafts, ...folderEvents(refs)]
        },
      })
      kick()
      const review = db
        .read((sqlite) => reviewsOf(sqlite, folder.key, ref))
        .find((one) => one.id === id)
      return review!
    },
  }
}
