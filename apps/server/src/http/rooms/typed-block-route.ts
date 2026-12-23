import { TypedBlockAnswerSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { typedBlockOf } from '../../domain/exchanges/typed-pages.ts'
import { HttpError } from '../../errors.ts'
import { runsScripts, sendPage } from '../page-view.ts'
import type { RoomRouteDeps } from './context.ts'

const ParamsSchema = z.object({
  messageId: z.string().min(1).max(200),
  block: z.coerce.number().int().positive(),
})
const QuerySchema = z.object({
  view: z.enum(['page']).optional(),
  scripts: z.enum(['1']).optional(),
  download: z.enum(['1']).optional(),
})

/**
 * A page or a drawing that an agent typed into the chat (RT.U1-21), for whoever may read the message. As a page it goes
 * out through `sendPage` alone, with every wall a file's page has.
 */
export function registerTypedBlockRoute(app: FastifyInstance, { db }: RoomRouteDeps): void {
  app.get('/api/messages/:messageId/blocks/:block', async (request, reply) => {
    const { messageId, block } = ParamsSchema.parse(request.params)
    const { view, scripts, download } = QuerySchema.parse(request.query)
    const found = db.read((sqlite) => typedBlockOf(sqlite, messageId, block))
    if (view === 'page') {
      if (found.kind !== 'page')
        throw new HttpError(415, 'unsupported', 'Only an HTML block can be shown as a page.')
      return sendPage(reply, found.code, runsScripts(request, scripts))
    }
    void reply.header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'no-store')
    if (download === '1') {
      return (
        reply
          .header('Content-Type', 'application/octet-stream')
          // The link that asks for it names the file, from the page's own title.
          .header('Content-Disposition', 'attachment')
          .header('Content-Security-Policy', "default-src 'none'; sandbox")
          .send(found.code)
      )
    }
    return TypedBlockAnswerSchema.parse(found)
  })
}
