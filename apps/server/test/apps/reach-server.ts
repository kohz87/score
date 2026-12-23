import Fastify from 'fastify'
import type { AddressInfo } from 'node:net'
import { loadWebAssets, registerWebAssets } from '../../src/http/web-assets.ts'
import { appsStage } from './apps-stage.ts'

/**
 * For e2e/v2-app-reach.spec.ts: Score's own built page with its real policy, and beside it apps that were saved in the real
 * store and go out by the real route (`registerAppRoutes`). `/api/trial/3` is short for the page of the fourth one, asked for
 * by a paired browser. `without`: headers that the apps go out without, to see what the other walls hold.
 */
export type Wall = 'connection-allowlist' | 'content-security-policy'
export async function reachServer(webApp: string, pages: string[], without: readonly Wall[] = []) {
  const saved: string[] = []
  let cookie = ''
  const app = Fastify({
    rewriteUrl(request) {
      const index = /^\/api\/trial\/(\d+)$/.exec(request.url!)?.[1]
      if (index === undefined) return request.url!
      request.headers.cookie = cookie
      return `/api/apps/${saved[Number(index)]}/versions/1/page`
    },
  })
  app.addHook('onSend', async (request, reply) => {
    if (request.url.startsWith('/api/apps/')) for (const wall of without) reply.removeHeader(wall)
  })
  registerWebAssets(app, loadWebAssets(webApp))
  const stage = appsStage(() => undefined, undefined, app)
  cookie = stage.cookie
  stage.say('made')
  for (const [index, html] of pages.entries()) {
    // Some ways are only a drawing or a line of text, which Score takes for no page.
    const file = stage.put(`${index}.html`, `<!doctype html>${html}`, 'made')
    saved.push((await stage.apps.create(file)).id)
  }
  await app.listen({ host: '127.0.0.1', port: 0 })
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  return { url, close: () => stage.close() }
}
