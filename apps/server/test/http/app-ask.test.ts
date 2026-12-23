import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, expect, test, vi } from 'vitest'
import type { Asker } from '../../src/apps/ask.ts'
import { SESSION_COOKIE } from '../../src/auth/cookies.ts'
import { PairingService } from '../../src/auth/pairing.ts'
import { registerErrorHandlers } from '../../src/errors.ts'
import { registerAppAskRoutes } from '../../src/http/app-ask.ts'
import { askDesk, HANGS, says, type AskDesk } from '../apps/ask-helpers.ts'

let app: FastifyInstance | undefined
afterEach(() => app?.close())

function serve(asker: Asker) {
  app = Fastify()
  registerErrorHandlers(app)
  const pairing = new PairingService()
  app.decorate('pairing', pairing)
  registerAppAskRoutes(app, { asker })
  const cookie = `${SESSION_COOKIE}=${pairing.createSession()}`
  const ask = (id: string, payload: object, headers: Record<string, string> = { cookie }) =>
    app!.inject({ method: 'POST', url: `/api/apps/${id}/ask`, payload, headers })
  return { app, cookie, ask }
}
const statuses = (server: AskDesk) => server.rows().map(({ status }) => status)

test('an app’s question is answered; only a paired browser may send one, and it names nothing but its version and the prompt', async () => {
  const server = askDesk(() => says('Seven.'))
  const id = await server.asking()
  const { ask } = serve(server.asker)
  expect((await ask(id, { version: 1, prompt: 'How many?' }, {})).statusCode).toBe(401)
  for (const body of [
    {},
    { prompt: 'a' },
    { version: 0, prompt: 'a' },
    { version: 1, prompt: ' ' },
    { version: 1, prompt: 'a', model: 'x' },
    { version: 1, prompt: 'a'.repeat(16_001) },
  ])
    // prettier-ignore
    expect((await ask(id, body)).statusCode).toBe(400)
  expect((await ask('nobody', { version: 1, prompt: 'How many?' })).statusCode).toBe(404)
  expect(server.rows()).toEqual([])
  const answer = await ask(id, { version: 1, prompt: 'How many?' })
  expect([answer.statusCode, answer.json()]).toEqual([200, { status: 'answered', text: 'Seven.' }])
  await server.apps.change(id, { asksModel: false })
  const refused = await ask(id, { version: 1, prompt: 'How many?' })
  expect(refused.statusCode).toBe(200)
  expect(refused.json()).toMatchObject({ status: 'refused' })
  expect(statuses(server)).toEqual(['done'])
})

test('closing the app ends its question, and the question counts whole', async () => {
  const server = askDesk(() => HANGS)
  const id = await server.asking()
  const { app: listening, cookie } = serve(server.asker)
  await listening.listen({ host: '127.0.0.1', port: 0 })
  const { port } = listening.server.address() as AddressInfo
  const headers = { cookie, 'content-type': 'application/json' }
  const sent = request({ port, host: '127.0.0.1', method: 'POST', path: `/api/apps/${id}/ask`, headers }) // prettier-ignore
  sent.on('error', () => {})
  sent.end(JSON.stringify({ version: 1, prompt: 'How many?' }))
  await vi.waitFor(() => expect(statuses(server)).toEqual(['reserved']))
  sent.destroy()
  await vi.waitFor(() => expect(statuses(server)).toEqual(['unknown']))
  expect(server.provider.requests[0]!.signal.aborted).toBe(true)
})

test('only the version that runs may ask: one that waits, an older one and one that never was are told so', async () => {
  const server = askDesk(() => says('Seven.'))
  const id = await server.asking()
  const { ask } = serve(server.asker)
  const asks = async (version: number) =>
    ((await ask(id, { version, prompt: 'How many?' })).json() as { status: string }).status
  const each = async () => [await asks(1), await asks(2), await asks(3)]
  const waiting = { html: '<p>Two</p>', agentId: 'designer', runId: null, note: '' }
  await server.apps.propose(id, waiting)
  expect(await each()).toEqual(['answered', 'refused', 'refused'])
  await server.apps.decide(id, 2, 'accept')
  expect(await each()).toEqual(['refused', 'answered', 'refused'])
  // Going back makes version 3: the page of version 1 is still an old one.
  await server.apps.decide(id, 1, 'restore')
  expect(await each()).toEqual(['refused', 'refused', 'answered'])
  // Nothing was sent or counted for the others.
  expect(statuses(server)).toEqual(['done', 'done', 'done'])
  expect(server.provider.requests).toHaveLength(3)
  expect((await ask(id, { version: 1, prompt: 'x' })).json()).toEqual({
    status: 'refused',
    reason: 'This version of the app isn’t the one in use, so it can’t ask a model.',
  })
})
