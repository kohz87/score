import {
  CodeCommentListSchema,
  CodeCommentPatchSchema,
  CodeCommentRequestSchema,
  CodeFolderAgentsSchema,
  CodePresenceSchema,
  CodeReviewListSchema,
  CodeReviewRequestSchema,
  FolderRefSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { opened, type CodeComments } from '../code/comments.ts'
import type { CodeFolders } from '../code/folders.ts'
import type { CodePresenceReader } from '../code/presence.ts'
import type { CodeReviews } from '../code/reviews.ts'
import type { CodeScreen } from '../code/screen.ts'
import type { ScoreDb } from '../db/index.ts'
import { codeRoutes } from './code-guard.ts'
import { answering } from './folder-files.ts'
import { requestIdempotency } from './idempotency.ts'

const RefParams = z.object({ ref: FolderRefSchema })
const CommentParams = RefParams.extend({ id: z.string().min(1).max(100) })
/** A comment with its line, every character written out. */
const ANSWER_MAX_BYTES = 192 * 1024
const CommentsQuery = z.object({ path: z.string().min(1).max(4096).optional() })

/** Comments on lines, who can be asked, who is in a file, and reviews (contract §30). Reading needs a paired browser too. */
export function registerCodeCommentRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    folders: Pick<CodeFolders, 'openFiles'>
    comments: CodeComments
    presence: CodePresenceReader
    reviews: CodeReviews
    screen: Pick<CodeScreen, 'agents'>
    clock?: () => number
  },
): void {
  const { db, folders, comments, presence, reviews, screen, clock = Date.now } = deps
  codeRoutes(app, (scope) => {
    const once = requestIdempotency(db, clock, ANSWER_MAX_BYTES)
    const base = '/api/code/folders/:ref'

    scope.get(`${base}/presence`, async (request) => {
      const { ref } = RefParams.parse(request.params)
      const folder = opened(await folders.openFiles(ref))
      return CodePresenceSchema.parse({ agents: await presence.whoIsIn(folder, clock()) })
    })

    scope.get(`${base}/agents`, async (request) => {
      const { ref } = RefParams.parse(request.params)
      return CodeFolderAgentsSchema.parse(await screen.agents(ref))
    })

    scope.get(
      `${base}/comments`,
      answering(async (request) => {
        const { ref } = RefParams.parse(request.params)
        const { path } = CommentsQuery.parse(request.query)
        return CodeCommentListSchema.parse({ comments: await comments.list(ref, path ?? null) })
      }),
    )
    scope.post(
      `${base}/comments`,
      once,
      answering(async (request, reply) => {
        const { ref } = RefParams.parse(request.params)
        const body = CodeCommentRequestSchema.parse(request.body)
        return reply.code(201).send(await comments.add(ref, body))
      }),
    )
    scope.patch(
      `${base}/comments/:id`,
      once,
      answering(async (request) => {
        const { ref, id } = CommentParams.parse(request.params)
        return comments.patch(ref, id, CodeCommentPatchSchema.parse(request.body))
      }),
    )

    scope.get(`${base}/reviews`, async (request) => {
      const { ref } = RefParams.parse(request.params)
      return CodeReviewListSchema.parse({ reviews: await reviews.list(ref) })
    })
    scope.post(`${base}/reviews`, once, async (request, reply) => {
      const { ref } = RefParams.parse(request.params)
      const body = CodeReviewRequestSchema.parse(request.body)
      return reply.code(201).send(await reviews.ask(ref, body))
    })
  })
}
