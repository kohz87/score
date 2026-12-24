import fs from 'node:fs'
import path from 'node:path'
import type { CodeComment, CodeReview, RunSummary, StreamEvent } from '@score/contract'
import { afterEach } from 'vitest'
import { createCodeComments, type CodeComments } from '../../src/code/comments.ts'
import { createCodePresence } from '../../src/code/presence.ts'
import type { ReviewChange } from '../../src/code/review-diff.ts'
import { createCodeReviews, type CodeReviews, type ReviewGit } from '../../src/code/reviews.ts'
import { createCodeScreen } from '../../src/code/screen.ts'
import {
  attachRunMessage,
  completeRunMessage,
  MessageRunSchema,
} from '../../src/domain/message-runs.ts'
import type { DomainEventDraft } from '../../src/hub/ingest.ts'
import { registerCodeCommentRoutes } from '../../src/http/code-comments.ts'
import { MediaStore } from '../../src/media/store.ts'
import { code, NOW, place, q, type Method, type Place } from './helpers.ts'

// Comments and reviews with a scripted agent: a turn waits until the test starts it, and says what the test says. Git is a
// table. Everything between the route and the turn is the real thing.

export const BRANCH = 'feature'
export const COMMIT = 'a'.repeat(40)

export interface Repo {
  tips: Map<string, string>
  changes: ReviewChange[] | null
  files: Map<string, string>
  /** Git doesn't answer. */
  broken: boolean
  /** Git answers only after this, with what is true then. */
  hold: Promise<void> | null
}
export interface Told {
  type: string
  folder: string
  id?: string
}

const running: { close(): Promise<void> }[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close()
})

export function commentPlace() {
  const at: Place = place()
  for (const id of ['reviewer', 'designer']) {
    const cwd = path.join(at.home, id)
    fs.mkdirSync(cwd)
    at.team.set(id, { cwd, engine: 'score', asked: 0 })
  }
  fs.mkdirSync(path.join(at.own, '.git'))
  const offReasons = new Map<string, string>()
  const count = { kicks: 0 }
  const repo: Repo = {
    tips: new Map([[BRANCH, COMMIT]]),
    changes: [{ path: 'a.ts', diff: 'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-one\n+two\n' }],
    files: new Map([['a.ts', 'one\ntwo\nthree\n']]),
    broken: false,
    hold: null,
  }
  const answer = async <T>(value: T): Promise<T> => {
    await repo.hold
    if (repo.broken) throw new Error('Git is gone.')
    return value
  }
  const git: ReviewGit = {
    tip: (_, branch) => answer(repo.tips.get(branch) ?? null),
    changes: () => answer(repo.changes),
    filesAt: (_, __, paths) => answer(new Map([...repo.files].filter(([p]) => paths.includes(p)))),
  }
  const deps = {
    ...{ db: at.db, ingest: at.ingest, folders: at.folders, agents: at.agents, git },
    engines: {
      listAgents: async () =>
        [...at.team.keys()].map((id) => ({ id, name: `Agent ${id}` }) as never),
      offReason: (id: string) => offReasons.get(id) ?? null,
    },
    media: new MediaStore(at.db, path.join(at.home, '.score', 'media')),
    kick: () => void (count.kicks += 1),
    onError: (error: unknown) => void at.errors.push(error),
  }
  let comments = createCodeComments(deps)
  let reviews = createCodeReviews(deps)
  running.push({ close: () => comments.close() }, { close: () => reviews.close() })
  const presence = createCodePresence(deps)
  const screen = createCodeScreen(deps)
  // The routes stay while a "restart" makes the services anew.
  registerCodeCommentRoutes(at.app, {
    ...{ db: at.db, folders: at.folders, presence, screen, clock: () => at.clock.now },
    comments: new Proxy({} as CodeComments, {
      get: (_, key) => Reflect.get(comments, key) as unknown,
    }),
    reviews: new Proxy({} as CodeReviews, {
      get: (_, key) => Reflect.get(reviews, key) as unknown,
    }),
  })
  const events: Told[] = []
  at.ingest.onCommitted((all) => {
    for (const { type, data } of all as StreamEvent[])
      if (type === 'line-comment.upserted' || type === 'code.folder.changed')
        events.push({ type, ...(data as { folder: string; id?: string }) })
  })

  let n = 0
  const summary = (
    id: string,
    agentId: string,
    status: RunSummary['status'],
  ): DomainEventDraft => ({
    type: 'run.updated',
    data: {
      ...{ id, agentId, origin: 'score', status, startedAt: NOW, endedAt: null, model: null },
      ...{ toolsUsed: [], tokens: null, costUsd: null, refs: [], gaps: [] },
    },
  })
  const h = {
    ...{ at, presence, screen, repo, count, offReasons, events },
    file(name: string, text: string) {
      const full = path.join(at.own, name)
      fs.mkdirSync(path.dirname(full), { recursive: true })
      fs.writeFileSync(full, text)
    },
    /** Until everything that was stored has been looked at. */
    async settle() {
      for (let round = 0; round < 3; round += 1) {
        await at.ingest.drain()
        await at.ingest.flushListeners()
        await comments.idle()
        await reviews.idle()
      }
    },
    /** Stops looking, as when Score is off. */
    async stop() {
      await comments.close()
      await reviews.close()
    },
    async restart() {
      await h.stop()
      comments = createCodeComments(deps)
      reviews = createCodeReviews(deps)
    },
    turns: () =>
      at.db.sqlite
        .prepare('SELECT * FROM message_runs ORDER BY created_at, rowid')
        .all()
        .map((row) => MessageRunSchema.parse(row)),
    /** The oldest turn that waits, of any message or of this one. */
    async start(agentId = 'builder', messageId?: string) {
      const turn = h
        .turns()
        .find(
          (one) =>
            one.agent_id === agentId &&
            one.state === 'pending' &&
            (messageId === undefined || one.parent_message_id === messageId),
        )!
      const runId = `run-${(n += 1)}`
      await at.ingest.submit({
        ...{ source: 'test', identity: `start:${runId}` },
        apply({ sqlite, now }) {
          sqlite
            .prepare(
              `INSERT INTO runs (id, profile, origin, status, started_at, updated_at, cost_usd)
               VALUES (?, ?, 'score', 'running', ?, ?, 0)`,
            )
            .run(runId, agentId, now, now)
          return [
            ...attachRunMessage(sqlite, turn.turn_id, runId, now),
            summary(runId, agentId, 'running'),
          ]
        },
      })
      return { runId, agentId, messageId: turn.message_id }
    },
    async finish(
      { runId, agentId }: { runId: string; agentId: string },
      output: string,
      status: 'completed' | 'failed' | 'cancelled' | 'interrupted' = 'completed',
    ) {
      await at.ingest.submit({
        ...{ source: 'test', identity: `end:${runId}` },
        apply({ sqlite, now }) {
          sqlite
            .prepare('UPDATE runs SET status = ?, updated_at = ?, ended_at = ? WHERE id = ?')
            .run(status, now, now, runId)
          return [
            ...completeRunMessage(sqlite, runId, now, { output, status, reply: output }),
            summary(runId, agentId, status),
          ]
        },
      })
    },
    async answer(output: string, agentId = 'builder') {
      const turn = await h.start(agentId)
      await h.finish(turn, output)
      await h.settle()
      return turn
    },
    send: (
      method: Method | 'PATCH',
      url: string,
      body?: object,
      headers?: Record<string, string>,
    ) => at.send(method as Method, url, body, headers),
    async ok<T>(method: Method | 'PATCH', url: string, body?: object): Promise<T> {
      const response = await h.send(method, url, body)
      if (response.statusCode >= 300) throw new Error(`${response.statusCode} ${response.body}`)
      return response.json<T>()
    },
    async comments(ref: string, file?: string) {
      const url = `${code(ref)}/comments${file === undefined ? '' : `?path=${q(file)}`}`
      return (await h.ok<{ comments: CodeComment[] }>('GET', url)).comments
    },
    add: (ref: string, body: object) =>
      h.ok<CodeComment>('POST', `${code(ref)}/comments`, { sendTo: null, text: 'Why?', ...body }),
    async reviews(ref: string) {
      return (await h.ok<{ reviews: CodeReview[] }>('GET', `${code(ref)}/reviews`)).reviews
    },
    /** The messages of the person, in order. */
    messages: () =>
      at.db.sqlite
        .prepare("SELECT id, room_id, parts FROM messages WHERE author_kind = 'you' ORDER BY rowid")
        .all()
        .map((row) => ({
          id: String(row['id']),
          roomId: String(row['room_id']),
          parts: JSON.parse(String(row['parts'])) as { kind: string; text?: string }[],
        })),
  }
  return h
}
export type CommentPlace = ReturnType<typeof commentPlace>
