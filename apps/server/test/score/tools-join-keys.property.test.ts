import fc from 'fast-check'
import { expect, test } from 'vitest'
import { anyKey, shapedKey } from '../helpers/made-up-keys.ts'
import { parseRouteTree } from '../helpers/route-tree.ts'
import { readStream } from '../hub/sse-helpers.ts'
import { filesOf, holds } from '../model-providers/model-providers-helpers.ts'
import { PASSWORD, say, settled, start, stop, type Joined } from './join-helpers.ts'
import { addWorker, cards, decide, waitingCard } from './tools-join-helpers.ts'

// The routes of Score agents' tools on a whole server: who may write, and 13 #15 for the secret of an outside server.

const routesOf = ({ server }: Joined) =>
  parseRouteTree(server.app.printRoutes({ commonPrefix: false }))
const OURS =
  /^\/api\/(?:mcp-servers|score-agents|model-providers|(?:settings\/)?shared-browser|agents\/:[A-Za-z]+\/(?:profile|bot-screen))(?:\/|$)/

test('no route that changes an agent, its place or an outside server works without pairing', async () => {
  const joined = await start()
  const { id } = await addWorker(joined)
  const writes = routesOf(joined).filter(
    ({ method, path }) => /^(?:POST|PUT|PATCH|DELETE)$/.test(method) && OURS.test(path),
  )
  // Six of outside servers, two of agents, three of a profile, four of a screen, six of the shared browser, the providers'.
  expect(writes.length).toBeGreaterThanOrEqual(26)
  const wrong: string[] = []
  for (const { method, path } of writes) {
    const response = await joined.server.app.inject({
      method: method as 'POST',
      // Fastify prints the route of a tool's level without the "/tools/" before its star.
      url: path.replace(/:[A-Za-z]+/g, id).replace(/\*$/, '/tools/x'),
      headers: { 'x-score-client': 'web' },
      payload: {},
    })
    if (response.statusCode !== 401 || !response.body.includes('not_paired'))
      wrong.push(`${method} ${path} -> ${response.statusCode}`)
  }
  expect(wrong).toEqual([])
}, 30_000)

test('the secret of an outside server is in no answer, event, log line or byte of the disk, while a card waits and after', async () => {
  await fc.assert(
    fc.asyncProperty(fc.oneof(anyKey, shapedKey), async (secret) => {
      const joined = await start()
      const { app, db } = joined.server
      const { id, chat } = await addWorker(joined)
      await joined.api('PUT', '/api/session/security/password', { password: PASSWORD })
      const said: [string, string][] = []
      const send = async (...[method, url, payload]: Parameters<Joined['request']>) => {
        const response = await joined.request(method, url, payload)
        said.push([`${method} ${url}`, response.body + JSON.stringify(response.headers)])
        return response
      }
      const abort = new AbortController()
      const paired = await app.inject({
        method: 'POST',
        url: '/api/session/pair',
        headers: { 'x-score-client': 'web' },
        payload: { token: app.pairing.createToken() },
      })
      const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
      const stream = await readStream(app, '/api/stream', abort.signal, { cookie })

      const server = {
        ...{ id: 'outside', label: 'Outside', url: 'https://tools.example/mcp', local: false },
        ...{ auth: 'bearer', secret, password: PASSWORD },
      }
      expect((await send('POST', '/api/mcp-servers', server)).statusCode).toBe(201)
      // Wrong passwords and a second try with it say nothing either.
      expect((await send('POST', '/api/mcp-servers', server)).statusCode).toBe(409)
      const wrong = { secret, password: `${PASSWORD} no` }
      expect((await send('PATCH', '/api/mcp-servers/outside', wrong)).statusCode).toBeGreaterThan(
        400,
      )
      await joined.api('PUT', '/api/mcp-servers/outside/agents', { agentIds: [id] })
      // Fake mode has no network, so the server isn't reached.
      expect((await send('POST', '/api/mcp-servers/outside/test', {})).statusCode).toBe(502)

      const opened = new Set<string>()
      const everyGet = async () => {
        const values: Record<string, string> = { agentId: id, id: 'outside', roomId: chat.roomId, jobId: chat.id } // prettier-ignore
        for (const { method, path } of routesOf(joined)) {
          if (method !== 'GET' || !path.startsWith('/api/') || /\*|^\/api\/stream$/.test(path))
            continue
          const url = path.replace(/:([A-Za-z]+)/g, (_, name) => values[name] ?? 'x')
          if ((await send('GET', url)).statusCode === 200) opened.add(url)
        }
      }
      const run = await say(joined, chat, 'Tidy up [fake:dangerous]')
      const card = await waitingCard(joined, run)
      await everyGet()
      await decide(joined, card, 'once')
      await settled(joined, run)
      expect(cards(joined, run)).toMatchObject([{ status: 'approved' }])
      await everyGet()
      for (const url of [
        '/api/mcp-servers',
        '/api/settings/sandbox',
        '/api/approvals',
        `/api/agents/${id}/profile`,
      ])
        // prettier-ignore
        expect([...opened]).toContain(url)

      said.push(['events', stream.frames.map((frame) => frame.raw).join('\n')])
      abort.abort()
      await stream.done
      said.push(['log', joined.log.join('\n')], ['database', filesOf(db)])
      for (const [where, text] of said) expect([where, holds(text, secret)]).toEqual([where, false])
      await stop(joined)
    }),
    // Each case starts a server.
    { numRuns: 3, endOnFailure: true },
  )
}, 90_000)
