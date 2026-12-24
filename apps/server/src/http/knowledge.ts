import fs from 'node:fs/promises'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  KnowledgeAccessRequestSchema,
  KnowledgeDocumentSchema,
  KnowledgeExportRequestSchema,
  KnowledgeExportSummarySchema,
  KnowledgeFolderRequestSchema,
  KnowledgeFromMediaRequestSchema,
  KnowledgeFromStagedRequestSchema,
  KnowledgeHistorySchema,
  KnowledgeInfoSchema,
  KnowledgeMoveRequestSchema,
  KnowledgeMoveResponseSchema,
  KnowledgeNoteSchema,
  KnowledgeRestoreRequestSchema,
  KnowledgeSearchResponseSchema,
  KnowledgeTreeSchema,
  KnowledgeUnzipResultSchema,
  KnowledgeUploadConflictSchema,
  KnowledgeUploadResultSchema,
  KnowledgeZipPreviewSchema,
  KnowledgeVersionSchema,
  KnowledgeWriteRequestSchema,
  KnowledgeWriteResponseSchema,
  KnowledgeFolderDeleteResponseSchema,
  KnowledgeFolderMoveRequestSchema,
  KnowledgeFolderMoveResponseSchema,
  KnowledgeFolderToInboxResponseSchema,
  KnowledgeTagsRequestSchema,
  KnowledgeTagsResponseSchema,
} from '@score/contract'
import { humanGuard } from '../auth/human.ts'
import { HttpError } from '../errors.ts'
import { MAX_STORE_BYTES, isDocumentPath } from '../knowledge/doc-types.ts'
import {
  EXPORT_TIMEOUT_MS,
  exportCandidates,
  exportFileName,
  exportStream,
  exportSummary,
  planExport,
} from '../knowledge/export.ts'
import { visibleTree } from '../knowledge/hidden-notes.ts'
import { MAX_NOTE_BYTES, parseNotePath } from '../knowledge/note.ts'
import { sniffImage } from '../media/sniff.ts'
import { ZipStaging } from '../knowledge/staging.ts'
import type { MediaStore } from '../media/store.ts'
import type { KnowledgeVault } from '../knowledge/vault.ts'
import { knowledgeViewer } from './knowledge-viewer.ts'

const WildcardSchema = z.object({ '*': z.string().min(1).max(4096) })
const SearchQuerySchema = z.object({
  q: z.string().max(500).default(''),
  limit: z.coerce.number().int().min(1).max(50).default(20),
})
const SettingsSchema = z
  .object({ agentAccess: z.boolean().optional(), memoryNotes: z.boolean().optional() })
  .refine((value) => value.agentAccess !== undefined || value.memoryNotes !== undefined)
const UploadQuerySchema = z.object({
  onConflict: KnowledgeUploadConflictSchema.default('ask'),
  mode: z.enum(['keep', 'unzip', 'preview']).default('keep'),
  folder: z.string().max(1024).optional(),
})
const DownloadQuerySchema = z.object({ download: z.enum(['1']).optional() })
const FolderDeleteQuerySchema = z
  .object({ contents: z.enum(['1']).optional(), to: z.enum(['inbox']).optional() })
  .refine((query) => !(query.contents && query.to), 'Delete what is in the folder, or keep it')
const COMMIT = /^[0-9a-f]{7,64}$/

// Knowledge (contract §12). Reads are open to any caller the server already trusts; every change needs a paired
// browser (**H**). Agents write through the bridge (6.4) via KnowledgeVault.writeNote, never through these routes.
export function registerKnowledgeRoutes(
  app: FastifyInstance,
  vault: KnowledgeVault,
  media?: MediaStore,
  staging?: ZipStaging,
): void {
  const guard = { preHandler: [humanGuard(app.pairing)] }
  // A note may be 8 MiB; the JSON envelope and escaping need headroom over Fastify's 1 MiB default.
  const write = { ...guard, bodyLimit: MAX_NOTE_BYTES * 2 + 64 * 1024 }
  const rest = (request: { params: unknown }) => WildcardSchema.parse(request.params)['*']

  const viewer = knowledgeViewer(app, vault)
  app.get('/api/knowledge', async (request) => KnowledgeInfoSchema.parse(viewer.info(request)))
  app.get('/api/knowledge/tree', async (request) => {
    const hidden = viewer.hiddenFrom(request)
    const tree = await vault.tree()
    return KnowledgeTreeSchema.parse(hidden ? visibleTree(tree, vault.hidden()) : tree)
  })
  app.get('/api/knowledge/search', async (request) => {
    const { q, limit } = SearchQuerySchema.parse(request.query)
    return KnowledgeSearchResponseSchema.parse({
      items: vault.search(q, limit, viewer.hiddenFrom(request)),
    })
  })

  // `*` swallows `/history`, `/versions/<commit>` and `/restore`: note paths end in `.md`, so the suffixes are
  // unambiguous.
  app.get('/api/knowledge/notes/*', async (request, reply) => {
    const target = rest(request)
    if (DownloadQuerySchema.parse(request.query).download !== undefined) {
      viewer.assertPerson(request)
      // The note exactly as stored (frontmatter included), read without following a symlink.
      const rel = parseNotePath(target)
      const abs = path.join(vault.vault, ...rel.split('/'))
      const stat = await fs.lstat(abs).catch(() => null)
      if (!stat?.isFile()) throw new HttpError(404, 'not_found', 'Couldn’t find that note.')
      const bytes = await vault.readContainedBuffer(abs)
      return reply
        .header('Content-Type', 'text/markdown; charset=utf-8')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', 'no-store')
        .header(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent(rel.split('/').pop()!)}`,
        )
        .send(bytes)
    }
    const history = /^(.+)\/history$/.exec(target)
    const version = /^(.+)\/versions\/([^/]+)$/.exec(target)
    // An older version may say what agents may not see now.
    if (history || version) viewer.assertPerson(request)
    if (history) return KnowledgeHistorySchema.parse({ items: await vault.history(history[1]!) })
    if (version) {
      if (!COMMIT.test(version[2]!))
        throw new HttpError(400, 'bad_request', 'That isn’t a valid version.')
      return KnowledgeVersionSchema.parse(await vault.version(version[1]!, version[2]!))
    }
    return KnowledgeNoteSchema.parse(await viewer.note(request, target))
  })

  app.put('/api/knowledge/notes/*', write, async (request) => {
    // The schema's own length cap would answer 400; the contract says 413 for an oversized note.
    const raw = request.body as { body?: unknown } | null
    if (typeof raw?.body === 'string' && raw.body.length > MAX_NOTE_BYTES)
      throw new HttpError(413, 'payload_too_large', 'That note is too large.')
    const body = KnowledgeWriteRequestSchema.parse(request.body)
    return KnowledgeWriteResponseSchema.parse(await vault.writeNote(rest(request), body))
  })

  app.post('/api/knowledge/notes/*', guard, async (request) => {
    const restore = /^(.+)\/restore$/.exec(rest(request))
    if (!restore) throw new HttpError(404, 'not_found', 'Couldn’t find that address.')
    const { commit } = KnowledgeRestoreRequestSchema.parse(request.body)
    return KnowledgeWriteResponseSchema.parse(await vault.restoreNote(restore[1]!, commit))
  })

  app.delete('/api/knowledge/notes/*', guard, async (request, reply) => {
    await vault.deleteNote(rest(request))
    return reply.code(204).send()
  })

  app.post('/api/knowledge/move-issue/dismiss', guard, async () => {
    await vault.dismissMoveIssue()
    return KnowledgeInfoSchema.parse(vault.info())
  })
  app.post('/api/knowledge/move', guard, async (request) => {
    const { from, to, updateLinks } = KnowledgeMoveRequestSchema.parse(request.body)
    // Documents (PLAN 6.6) move by the same route; they have no links to rewrite.
    if (isDocumentPath(from))
      return KnowledgeMoveResponseSchema.parse(await vault.docs.move(from, to))
    return KnowledgeMoveResponseSchema.parse(await vault.moveNote(from, to, updateLinks))
  })

  app.put('/api/knowledge/access', guard, async (request) => {
    const { path, access } = KnowledgeAccessRequestSchema.parse(request.body)
    await vault.setAccess(path, access)
    return { path, access }
  })
  app.post('/api/knowledge/tags', guard, async (request) => {
    const { path, add, remove } = KnowledgeTagsRequestSchema.parse(request.body)
    return KnowledgeTagsResponseSchema.parse(await vault.tagNote(path, { add, remove }))
  })

  // ---- documents and folders (PLAN 6.6) ----------------------------------------------------------------------

  app.get('/api/knowledge/documents/*', async (request) => {
    viewer.assertSeen(request, rest(request), 'document')
    const document = await vault.docs.get(rest(request))
    viewer.assertSeen(request, rest(request), 'document')
    return KnowledgeDocumentSchema.parse(document)
  })

  app.delete('/api/knowledge/documents/*', guard, async (request, reply) => {
    await vault.docs.delete(rest(request))
    return reply.code(204).send()
  })

  // The bytes are served by kind and never reinterpreted: images inline, everything else (PDF and Word included) as a
  // download, always under a sandbox CSP, so an uploaded HTML or PDF can't run on Score's origin.
  app.get('/api/knowledge/files/*', async (request, reply) => {
    const { download } = DownloadQuerySchema.parse(request.query)
    // Through the index first where somebody may not see it all: it knows a file that was moved outside Score.
    if (viewer.hiddenFrom(request)) await vault.docs.get(rest(request))
    viewer.assertSeen(request, rest(request), 'document')
    const file = await vault.docs.open(rest(request))
    // The reply is closed with the connection, so no descriptor outlives it.
    reply.raw.once('close', () => file.stream.destroy())
    void reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'no-store')
    const inline = file.type === 'image' && download === undefined
    const type = inline
      ? (sniffImage(file.head) ?? 'application/octet-stream')
      : 'application/octet-stream'
    return reply
      .header('Content-Type', type)
      .header('Content-Length', file.size)
      .header(
        'Content-Disposition',
        inline ? 'inline' : `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      )
      .send(file.stream)
  })

  // ---- export (PLAN 6.7) -------------------------------------------------------------------------------------

  const planFrom = async (body: unknown) =>
    planExport(
      vault.vault,
      exportCandidates(await vault.tree()),
      KnowledgeExportRequestSchema.parse(body),
    )
  app.post('/api/knowledge/export/summary', guard, async (request) =>
    KnowledgeExportSummarySchema.parse(exportSummary(await planFrom(request.body))),
  )
  app.post('/api/knowledge/export', guard, async (request, reply) => {
    const plan = await planFrom(request.body)
    const now = new Date()
    const stream = exportStream(vault.vault, plan, now)
    const timer = setTimeout(() => stream.destroy(new Error('Export timed out')), EXPORT_TIMEOUT_MS)
    stream.once('close', () => clearTimeout(timer))
    // A closed connection stops the read; no orphaned file handles.
    reply.raw.once('close', () => stream.destroy())
    return reply
      .header('Content-Type', 'application/zip')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'no-store')
      .header('Content-Disposition', `attachment; filename="${exportFileName(plan, now)}"`)
      .send(stream)
  })

  app.post('/api/knowledge/folders', guard, async (request, reply) => {
    const { path } = KnowledgeFolderRequestSchema.parse(request.body)
    return reply.code(201).send(await vault.createFolder(path))
  })
  // 3.14.5 (owner): a folder can be renamed or moved, and deleted with what is in it (after the page confirms).
  app.post('/api/knowledge/folders/move', guard, async (request) => {
    const { from, to, updateLinks } = KnowledgeFolderMoveRequestSchema.parse(request.body)
    return KnowledgeFolderMoveResponseSchema.parse(await vault.moveFolder(from, to, updateLinks))
  })
  app.delete('/api/knowledge/folders/*', guard, async (request, reply) => {
    const { contents, to } = FolderDeleteQuerySchema.parse(request.query ?? {})
    if (to)
      return KnowledgeFolderToInboxResponseSchema.parse(await vault.folderToInbox(rest(request)))
    if (contents)
      return KnowledgeFolderDeleteResponseSchema.parse(
        await vault.deleteFolderWithContents(rest(request)),
      )
    await vault.deleteFolder(rest(request))
    return reply.code(204).send()
  })

  if (media)
    app.post('/api/knowledge/files-from-media', guard, async (request, reply) => {
      const body = KnowledgeFromMediaRequestSchema.parse(request.body)
      const stored = media.read(body.mediaId)
      if (!stored) throw new HttpError(404, 'not_found', 'That attachment is no longer stored.')
      const result = await vault.docs.upload(body.path, stored.bytes, body.onConflict)
      return reply.code(201).send(KnowledgeUploadResultSchema.parse(result))
    })

  // Keep or unzip a zip bytes-first; the PUT and files-from-staged share it so their rules can't drift.
  const storeFile = async (
    target: string,
    bytes: Buffer,
    mode: 'keep' | 'unzip',
    folderInput: string | undefined,
    onConflict: z.infer<typeof KnowledgeUploadConflictSchema>,
  ) => {
    const name = target.split('/').pop()!
    if (mode === 'unzip' && /\.zip$/i.test(name)) {
      const folder =
        folderInput ?? [...target.split('/').slice(0, -1), name.replace(/\.zip$/i, '')].join('/')
      return KnowledgeUnzipResultSchema.parse(
        await vault.docs.unzip(bytes, name, folder, onConflict),
      )
    }
    return KnowledgeUploadResultSchema.parse(await vault.docs.upload(target, bytes, onConflict))
  }

  if (staging)
    app.post('/api/knowledge/files-from-staged', guard, async (request, reply) => {
      const body = KnowledgeFromStagedRequestSchema.parse(request.body)
      // One request at a time per stage: a success uses it up, a 409 exists keeps it for the retry.
      const result = await staging.use(body.stagedId, body.path, (bytes) =>
        storeFile(body.path, bytes, body.mode, body.folder, body.onConflict),
      )
      if (result === 'gone')
        throw new HttpError(
          404,
          'staged_gone',
          'That upload is no longer kept. Send the file again.',
        )
      if (result === 'mismatch')
        throw new HttpError(409, 'staged_mismatch', 'That upload was previewed for another file.')
      return reply.code(201).send(result)
    })

  // The raw-body parser lives in its own scope so no other route accepts that content type.
  void app.register(async (scope) => {
    const limit = MAX_STORE_BYTES + 1024
    scope.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: limit },
      (_request, body, done) => done(null, body),
    )
    scope.put(
      '/api/knowledge/files/*',
      {
        bodyLimit: limit,
        // Before the body is read, so an unpaired caller can't make the server buffer megabytes.
        onRequest: async (request) => viewer.assertPerson(request),
      },
      async (request, reply) => {
        if (!Buffer.isBuffer(request.body))
          throw new HttpError(400, 'bad_request', 'No file was sent.')
        // The parser allows a little slack for the envelope; the cap on the file is exact, in every mode.
        if (request.body.length > MAX_STORE_BYTES)
          throw new HttpError(413, 'payload_too_large', 'Files can be at most 256 MB.')
        const target = rest(request)
        const query = UploadQuerySchema.parse(request.query)
        if (query.mode === 'preview' && /\.zip$/i.test(target)) {
          const preview = KnowledgeZipPreviewSchema.parse(await vault.docs.zipPreview(request.body))
          const staged = staging ? await staging.put(target, request.body) : null
          return { ...preview, staged }
        }
        return reply
          .code(201)
          .send(
            await storeFile(
              target,
              request.body,
              query.mode === 'unzip' ? 'unzip' : 'keep',
              query.folder,
              query.onConflict,
            ),
          )
      },
    )
  })

  app.put('/api/knowledge/settings', guard, async (request) => {
    const { agentAccess, memoryNotes } = SettingsSchema.parse(request.body)
    if (agentAccess !== undefined) vault.setAgentAccess(agentAccess)
    if (memoryNotes !== undefined) vault.setMemoryNotes(memoryNotes)
    return KnowledgeInfoSchema.parse(vault.info())
  })
}
