import Fastify, { type FastifyInstance } from 'fastify'
import type { AddressInfo } from 'node:net'
import { sendApp } from '../../src/apps/serve.ts'
import { loadWebAssets, registerWebAssets } from '../../src/http/web-assets.ts'

/**
 * For e2e/v2-app-reach.spec.ts: Score's own built page with its real policy, and beside it apps served by `sendApp`. No
 * route of Score serves an app yet.
 */
export async function reachServer(webApp: string, apps: string[]) {
  const app: FastifyInstance = Fastify()
  registerWebAssets(app, loadWebAssets(webApp))
  app.get<{ Params: { index: string } }>('/api/trial/:index', (request, reply) =>
    sendApp(request, reply, apps[Number(request.params.index)]!),
  )
  await app.listen({ host: '127.0.0.1', port: 0 })
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  return { url, close: () => app.close() }
}
