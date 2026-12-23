import {
  CodeAuthorAnswerSchema,
  CodeAuthorSchema,
  FolderRefSchema,
  GitCommitRequestSchema,
  GitCommitIdSchema,
  GitDiffSchema,
  GitDiscardedSchema,
  GitFilesRequestSchema,
  GitStateSchema,
  GitSwitchRequestSchema,
  GitUndoRequestSchema,
  type CodeAuthor,
  type GitState,
} from '@score/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { humanGuard, requirePaired } from '../auth/human.ts'
import { isClosed, type CodeFolders } from '../code/folders.ts'
import type { CodeGit } from '../code/git/code-git.ts'
import type { GitFolder } from '../code/git/git-run.ts'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import { assertRoot } from './folder-files.ts'
import { requestIdempotency } from './idempotency.ts'

const RefParams = z.object({ ref: FolderRefSchema })
const DiffQuery = z.object({
  path: z.string().min(1).max(4096),
  staged: z.enum(['0', '1', 'false', 'true']).default('0'),
})
/** What a receipt keeps of an answer: all but the state. */
const DoneSchema = z.object({
  done: z
    .union([z.object({ id: GitCommitIdSchema }), GitDiscardedSchema.pick({ undo: true })])
    .nullable(),
})
type Done = z.infer<typeof DoneSchema>['done']
const AUTHOR = 'code.author'
/** A list of 5,000 files with what was seen of each. */
const BODY_MAX_BYTES = 8 * 1024 * 1024

/** The folder of the address, when Git works in it now and it is the one the page showed. */
export async function openForGit(
  folders: Pick<CodeFolders, 'openFolder'>,
  request: FastifyRequest,
): Promise<GitFolder> {
  const { ref } = RefParams.parse(request.params)
  const folder = await folders.openFolder(ref)
  if (isClosed(folder)) throw new HttpError(folder.status, folder.code, folder.reason)
  assertRoot(request, folder.root, 'This folder')
  const reason = folder.git.reason ?? folder.box.reason
  if (reason !== null) throw new HttpError(409, 'conflict', reason)
  return { ref, root: folder.root, key: folder.key }
}

/** Git in Code, and whose name stands on commits (contract §30). */
export function registerCodeGitRoutes(
  app: FastifyInstance,
  deps: { db: ScoreDb; folders: CodeFolders; git: CodeGit; clock?: () => number },
): void {
  const { db, folders, git, clock } = deps

  const authorNow = (): CodeAuthor | null => {
    const row = db.read((sqlite) =>
      sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(AUTHOR),
    )
    return row === undefined
      ? null
      : CodeAuthorSchema.parse(JSON.parse(z.string().parse(row.value)))
  }

  const open = (request: FastifyRequest) => openForGit(folders, request)

  /** The state after an act, until its answer is sent. */
  const states = new WeakMap<FastifyRequest, GitState>()
  const once = requestIdempotency(db, clock)
  /**
   * A state can be larger than a receipt may be. So the handler answers with what was done, which is what the receipt keeps, and
   * the state is put in here: the one after the act, or, for a repeated request, today's.
   */
  async function withState(request: FastifyRequest, reply: FastifyReply, payload: unknown) {
    if (reply.statusCode >= 300) return payload
    const { done } = DoneSchema.parse(JSON.parse(z.string().parse(payload)))
    const state = GitStateSchema.parse(
      states.get(request) ?? (await git.state(await open(request))),
    )
    return JSON.stringify(done === null ? state : { ...done, git: state })
  }

  void app.register(async (scope) => {
    // onRequest: before a body is read.
    scope.addHook('onRequest', async (request, reply) => {
      requirePaired(app.pairing, request.headers.cookie)
      void reply.header('Cache-Control', 'no-store')
    })
    // And once the body is there: a browser that was removed meanwhile could have held it back.
    scope.addHook('preHandler', humanGuard(app.pairing))

    scope.get('/api/code/author', async () => CodeAuthorAnswerSchema.parse({ author: authorNow() }))
    scope.put('/api/code/author', async (request) => {
      const author = CodeAuthorSchema.parse(request.body)
      db.tx((sqlite) =>
        sqlite
          .prepare(
            'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
          )
          .run(AUTHOR, JSON.stringify(author)),
      )
      return CodeAuthorAnswerSchema.parse({ author })
    })

    const base = '/api/code/folders/:ref/git'
    scope.get(base, async (request) => GitStateSchema.parse(await git.state(await open(request))))
    scope.get(`${base}/diff`, async (request) => {
      const { path, staged } = DiffQuery.parse(request.query)
      const folder = await open(request)
      return GitDiffSchema.parse(await git.diff(folder, path, staged === '1' || staged === 'true'))
    })

    /** `done`: what the answer has beside the state; null: it is the state. */
    const post = (
      name: string,
      act: (body: unknown, folder: GitFolder) => Promise<{ done: Done; state: GitState }>,
      status = 200,
    ) =>
      scope.post(
        `${base}/${name}`,
        {
          ...{ bodyLimit: BODY_MAX_BYTES, preHandler: once.preHandler },
          onSend: [once.onSend, withState],
        },
        async (request, reply) => {
          const { done, state } = await act(request.body, await open(request))
          states.set(request, state)
          return reply.code(status).send({ done })
        },
      )

    post('stage', async (body, folder) => ({
      ...{ done: null, state: await git.stage(folder, GitFilesRequestSchema.parse(body)) },
    }))
    post('unstage', async (body, folder) => ({
      ...{ done: null, state: await git.unstage(folder, GitFilesRequestSchema.parse(body)) },
    }))
    post('switch', async (body, folder) => ({
      ...{ done: null, state: await git.switch(folder, GitSwitchRequestSchema.parse(body)) },
    }))
    post('undo', async (body, folder) => ({
      ...{ done: null, state: await git.undo(folder, GitUndoRequestSchema.parse(body).id) },
    }))
    post('discard', async (body, folder) => {
      const { git: state, undo } = await git.discard(folder, GitFilesRequestSchema.parse(body))
      return { done: { undo }, state }
    })
    post(
      'commit',
      async (body, folder) => {
        const wanted = GitCommitRequestSchema.parse(body)
        const author = authorNow()
        if (author === null)
          throw new HttpError(409, 'conflict', 'Say first whose name stands on your commits.')
        const { git: state, id } = await git.commit(folder, wanted, author)
        return { done: { id }, state }
      },
      201,
    )
  })
}
