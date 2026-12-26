import { APP_FILE_MAX, AppUploadSchema } from '@score/contract'
import type { FastifyReply } from 'fastify'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import { keepFile } from '../store.ts'
import { MessageParams, readMessage } from './chats.ts'
import { asked, phoneIn, stillAllowed, type AppApiDeps, type FileShown, type Part } from './context.ts' // prettier-ignore
import { filesOf } from './views.ts'

// Files up and down (decision 232). Up: the bytes alone, checked and kept as every upload is. Down: only by the message that shows the
// file, by the rules that Telegram's bot has too, so nobody can ask for a path.

/** At one time, of all phones together: each is held in memory. */
const AT_ONCE = 3
export const FileNumberSchema = z.string().regex(/^\d{1,2}$/).transform(Number) // prettier-ignore

/** The bytes, or the sentence that says why they stay in Score. */
export async function sendFile(
  deps: Pick<AppApiDeps, 'readFile'>,
  file: FileShown | undefined,
  reply: FastifyReply,
) {
  if (!file) throw new HttpError(404, 'not_found', 'Couldn’t find that file.')
  const read = await deps.readFile(file)
  if (typeof read === 'string') throw new HttpError(409, 'only_in_score', read)
  return reply
    .header('content-type', 'application/octet-stream')
    .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(read.name)}`)
    .send(read.bytes)
}

export const fileRoutes: Part = (app, deps) => {
  const { db, media, clock } = deps
  let under = 0
  const Upload = z
    .object({
      name: z.string().min(1).max(200).regex(/^[^\p{Cc}/\\]+$/u), // prettier-ignore
      type: z.string().min(1).max(128).optional(),
    })
    .strict()

  const FileParams = MessageParams.extend({
    n: FileNumberSchema,
  })

  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: APP_FILE_MAX },
    (_request, body, done) => done(null, body),
  )
  app.post(
    '/files',
    {
      bodyLimit: APP_FILE_MAX,
      // Before a byte of the body is read.
      async onRequest(_request, reply) {
        if (under >= AT_ONCE)
          throw new HttpError(429, 'busy', 'Too many files at once. Try again in a moment.')
        under += 1
        reply.raw.once('close', () => (under -= 1))
      },
    },
    (request) => {
      const { name, type } = asked(Upload, request.query)
      if (!Buffer.isBuffer(request.body)) throw new HttpError(400, 'bad_request', 'Send the file.')
      const { id } = phoneIn(request)
      const still = stillAllowed(request)
      const { mediaId, size, contentType } = media.store(request.body, type, name, still)
      db.tx((sqlite) => {
        still(sqlite)
        keepFile(sqlite, { phoneId: id, mediaId, name }, new Date(clock()).toISOString())
      })
      return AppUploadSchema.parse({ id: mediaId, name, size, type: contentType })
    },
  )

  app.get('/chats/:chatId/messages/:messageId/files/:n', async (request, reply) => {
    const { n, ...at } = asked(FileParams, request.params)
    const { files } = filesOf(
      db.read((sqlite) => readMessage(sqlite, at)),
      deps,
    )
    return sendFile(deps, files[n], reply)
  })
}
