import { APP_ROOT, APP_TOO_OLD, OLDEST_APP } from '@score/contract'
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify'
import { createServer } from 'node:http'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import { refuseForeignTargets } from '../../request-target.ts'
import { hangUp } from '../linking.ts'
import { phoneOf, seen } from '../store.ts'
import { chatRoutes } from './chats.ts'
import { stillAllowed, type AppApiDeps, type Part } from './context.ts'
import { agentRoutes } from './agents.ts'
import { deviceRoutes } from './device.ts'
import { drawnRoute } from './drawn.ts'
import { fileRoutes } from './files.ts'
import { memoryRoutes } from './memory.ts'
import { noteWriteRoutes } from './notes-write.ts'
import { noteRoutes } from './notes.ts'
import { reportRoutes } from './reports.ts'
import { doorRoutes } from './routes.ts'
import { screenStopRoute } from './screens-stop.ts'
import { screenRoutes } from './screens.ts'
import { streamRoute } from './stream.ts'
import { startRoute } from './start-tasks.ts'
import { taskActRoutes } from './task-acts.ts'
import { taskRoutes } from './tasks.ts'
import { updateRoute } from './update.ts'
import { waitingRoutes } from './waiting.ts'

// The app's API as an application of its own (decision 232). It has no page, no file, no cookie, no hook and no route of Score's
// other server, and it never listens: `listener.ts` hands it connections whose key is known.

const HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
/** They answer an app of any age: what is wrong, and the newer app. */
const ANY_AGE: ReadonlySet<string | undefined> = new Set([
  `${APP_ROOT}/hello`,
  `${APP_ROOT}/update`,
])
const BUILD = z.string().regex(/^\d{1,9}$/).transform(Number) // prettier-ignore

const PARTS: readonly Part[] = [
  ...[
    deviceRoutes,
    updateRoute,
    chatRoutes,
    waitingRoutes,
    taskRoutes,
    taskActRoutes,
    startRoute,
    reportRoutes,
    screenRoutes,
    screenStopRoute,
    agentRoutes,
    noteRoutes,
    noteWriteRoutes,
    memoryRoutes,
    fileRoutes,
    drawnRoute,
    streamRoute,
  ],
]

export async function buildAppApi(
  deps: AppApiDeps,
  parts: readonly Part[] = PARTS,
): Promise<FastifyInstance> {
  const { db, clock } = deps
  let closing = false
  const app = Fastify({
    logger: false,
    exposeHeadRoutes: false,
    // A text of 16 KB as JSON, whatever is in it. Files have a limit of their own.
    bodyLimit: 128 * 1024,
    routerOptions: { maxParamLength: 256 },
    // A path it can't read, or with too long an id: no route and no hook of the app sees that one.
    frameworkErrors: (error, _request, reply) => refuse(error, reply),
    serverFactory(handler) {
      const server = createServer(
        {
          // Who asks shows in the key. Node would refuse one without a `Host` in its own words.
          requireHostHeader: false,
          ...{ maxHeaderSize: 8192, headersTimeout: 10_000, connectionsCheckingInterval: 5000 },
          // A file of 25 MB over a slow connection.
          ...{ requestTimeout: 180_000, keepAliveTimeout: 65_000 },
        },
        (request, response) => {
          if (!closing) return handler(request, response)
          response.writeHead(503, { ...HEADERS, 'content-type': 'application/json; charset=utf-8', connection: 'close' }) // prettier-ignore
          response.end(JSON.stringify(said('closing', 'Score is closing. Try again in a moment.')))
        },
      )
      // An `Expect` that Node doesn't know, which it would refuse itself, says nothing here.
      server.on('checkExpectation', (request, response) => server.emit('request', request, response)) // prettier-ignore
      server.maxHeadersCount = 40
      // Nothing moved in either direction. The stream has its heartbeat.
      server.timeout = 120_000
      hangUp(server)
      return server
    },
  })
  app.addHook('preClose', async () => void (closing = true))
  app.addHook('onRoute', ({ method, url }) => {
    for (const one of [method].flat())
      if (!doorRoutes.has(`${one} ${url}`))
        throw new Error(`${one} ${url} isn’t a route of the app`)
  })
  // The body is what its route expects or it is refused: no text, no form.
  app.removeContentTypeParser('text/plain')

  app.addHook('onRequest', async (request, reply) => {
    void reply.headers(HEADERS)
    const guest = deps.guestOf(request.raw.socket)
    const phone = guest && db.read((sqlite) => phoneOf(sqlite, guest.id))
    if (!guest || !phone) {
      // Removed a moment ago, and its connection is ending.
      reply.hijack()
      reply.raw.destroy()
      return
    }
    request.phone = phone
    db.tx((sqlite) => seen(sqlite, phone.id, guest.place, clock()))
    const build = BUILD.safeParse(request.headers['x-score-app'])
    if (!ANY_AGE.has(request.routeOptions.url) && !((build.data ?? 0) >= OLDEST_APP))
      throw new HttpError(426, 'app_too_old', APP_TOO_OLD)
  })
  // After the hook above: who isn't known any more hears nothing at all.
  refuseForeignTargets(app)
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send(said('not_found', 'Couldn’t find that.')),
  )
  function refuse(error: unknown, reply: FastifyReply) {
    void reply.headers(HEADERS)
    if (error instanceof HttpError)
      return reply.code(error.status).send(said(error.code, error.message))
    const { data } = z.object({ statusCode: z.int().min(400).max(499) }).safeParse(error)
    if (data?.statusCode === 413)
      return reply.code(413).send(said('payload_too_large', 'That is too large to send.'))
    if (data) return reply.code(400).send(said('bad_request', 'Score couldn’t read that.'))
    deps.onError(error)
    return reply.code(500).send(said('internal', 'Something went wrong inside Score. Try again.'))
  }
  app.setErrorHandler((error, _request, reply) => refuse(error, reply))
  await app.register(
    async (scope) => {
      // Looked at once here for every route of a chat, and again where something is written (`stillAllowed`).
      scope.addHook('preHandler', async (request) => void db.read(stillAllowed(request)))
      for (const part of parts) part(scope, deps)
    },
    { prefix: APP_ROOT },
  )
  await app.ready()
  return app
}
const said = (code: string, message: string) => ({ error: { code, message } })
