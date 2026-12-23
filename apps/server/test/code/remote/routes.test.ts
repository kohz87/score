import { CodeAskSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { registerCodeCommandRoutes } from '../../../src/http/code-commands.ts'
import { registerCodeRemoteRoutes } from '../../../src/http/code-remote.ts'
import { AGENT, code, PROJECT, q } from '../helpers.ts'
import { ended, serve, world } from './helpers.ts'

test('over HTTP: a paired browser, a repository and the box; once for a key; and the answer pushes', async () => {
  const at = world()
  const server = serve(at)
  const { app, db, folders } = at.at
  registerCodeRemoteRoutes(app, { db, folders, remote: server.remote })
  registerCodeCommandRoutes(app, { db, asks: server.asks, commands: {} as never })
  const body = { head: at.head(), branch: 'main' }
  const key = { 'idempotency-key': 'one' }
  for (const way of ['push', 'pull']) {
    const send = (ref: string, payload: object = body, headers = {}, query = '') =>
      at.at.send('POST', `${code(ref)}/git/${way}${query}`, payload, headers)
    expect((await send(AGENT, body, { cookie: '' })).statusCode).toBe(401)
    expect((await send(PROJECT)).statusCode).toBe(409)
    expect((await send('project:nothing')).statusCode).toBe(404)
    expect((await send(AGENT, body, {}, `?root=${q('/elsewhere')}`)).statusCode).toBe(409)
    // Nobody can say where to, or that it is allowed.
    for (const more of [{ address: 'https://x.example/a' }, { force: true }, { branch: '-x' }])
      expect((await send(AGENT, { ...body, ...more })).statusCode).toBe(400)
    Object.assign(at.at.docker, { ready: false, reason: 'Docker isn’t running.' })
    expect((await send(AGENT)).json().error.message).toBe('Docker isn’t running.')
    Object.assign(at.at.docker, { ready: true, reason: null })
  }
  expect(server.asks.list()).toEqual([])
  const url = `${code(AGENT)}/git/push`
  const [first, again] = [
    await at.at.send('POST', url, body, key),
    await at.at.send('POST', url, body, key),
  ]
  expect([first.statusCode, first.headers['cache-control']]).toEqual([201, 'no-store'])
  expect(again.json()).toEqual(first.json())
  expect(server.asks.list()).toHaveLength(1)
  const { id, digest } = CodeAskSchema.parse(first.json())
  const answer = await at.at.send('POST', `/api/code/asks/${id}/answer`, {
    choice: 'allow',
    digest,
  })
  expect(answer.json()).toMatchObject({ id, state: 'used' })
  expect((await ended(server, id)).state).toBe('ok')
  expect(at.arrived()).toBe(body.head)
})
