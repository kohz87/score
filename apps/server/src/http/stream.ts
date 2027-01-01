import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { passageOf } from '../auth/door-passage.ts'
import { humanGuard } from '../auth/human.ts'
import { createFanout, type FanoutOptions } from '../hub/fanout.ts'
import type { Ingest } from '../hub/ingest.ts'
import { serveStream, type PageStreamOptions } from '../hub/sse.ts'

const CursorSchema = z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative())
const QuerySchema = z.object({ since: z.string().optional(), epoch: z.string().optional() })

export interface StreamRouteOptions extends Omit<PageStreamOptions, 'fanout' | 'logError'> {
  ingest: Ingest
  remote?: boolean
  fanoutOptions?: FanoutOptions
}

export function registerStreamRoute(app: FastifyInstance, options: StreamRouteOptions): void {
  const fanout = createFanout(options.ingest, options.fanoutOptions)
  app.addHook('preClose', async () => fanout.close())
  // Every event may hold what people and agents wrote, so in every mode only a paired browser gets the stream. An unpaired
  // one is told so and nothing else: no hello, no epoch, no head.
  app.get('/api/stream', { preHandler: humanGuard(app.pairing) }, async (request, reply) => {
    const query = QuerySchema.parse(request.query)
    const input = request.headers['last-event-id'] ?? query.since
    const cursor = input === undefined ? undefined : CursorSchema.parse(input)
    reply.hijack()
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': options.remote || passageOf(request) ? 'no-store' : 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    })
    const unwatch = app.pairing.watch(request.headers.cookie, () => reply.raw.destroy())
    reply.raw.once('close', unwatch)
    if (reply.raw.destroyed) return
    await serveStream(
      reply.raw,
      { cursor, epoch: query.epoch },
      {
        ...options,
        fanout,
        logError: (error) =>
          request.log.error({ err: error }, 'Stream replay failed; closing connection'),
      },
    )
  })
}
