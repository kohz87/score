import { AppAskRequestSchema, AppStateRequestSchema, type AppAskResponse, type AppJson } from '@score/contract' // prettier-ignore
import Fastify, { type FastifyInstance } from 'fastify'
import type { AddressInfo } from 'node:net'
import { sendApp } from '../../src/apps/serve.ts'
import { loadWebAssets, registerWebAssets } from '../../src/http/web-assets.ts'

/**
 * For e2e/v2-app-frame.spec.ts: a built page with Score's real policy, apps served by `sendApp`, and the four calls that
 * `AppFrame` makes (contract section 29), kept in memory.
 */
export interface TrialApp {
  html: string
  data?: AppJson
  state?: AppJson
  answer?: (prompt: string) => AppAskResponse
}
export async function frameServer(webApp: string, apps: Record<string, TrialApp>) {
  const app: FastifyInstance = Fastify()
  /** Every call that changes something or costs something, in order. */
  const calls: string[] = []
  registerWebAssets(app, loadWebAssets(webApp))
  app.get<{ Params: { id: string } }>('/api/apps/:id/versions/1/page', (request, reply) =>
    sendApp(request, reply, apps[request.params.id]!.html),
  )
  app.get<{ Params: { id: string } }>('/api/apps/:id/data', ({ params }) => {
    const { data = null, state = null } = apps[params.id]!
    return { data, at: data === null ? null : '2026-12-23T08:00:00.000Z', state }
  })
  app.put<{ Params: { id: string } }>('/api/apps/:id/state', async ({ params, body }, reply) => {
    const { state } = AppStateRequestSchema.parse(body)
    apps[params.id]!.state = state
    calls.push(`${params.id} save ${JSON.stringify(state)}`)
    return reply.code(204).send()
  })
  app.post<{ Params: { id: string } }>('/api/apps/:id/ask', async ({ params, body }) => {
    const { prompt } = AppAskRequestSchema.parse(body)
    calls.push(`${params.id} ask ${prompt}`)
    return apps[params.id]!.answer!(prompt)
  })
  await app.listen({ host: '127.0.0.1', port: 0 })
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  return { url, calls, close: () => app.close() }
}
