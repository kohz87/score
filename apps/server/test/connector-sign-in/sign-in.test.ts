import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { NODE_DEPS } from '../../src/net/pinned-deps.ts'
import type { SaidThere } from '../../src/fake/connector-services.ts'
import {
  addressOf,
  CLIENT,
  HERE,
  MINUTE,
  PASSWORD,
  refusal,
  RETURN,
  signInWorld,
} from './sign-in-helpers.ts'

const TYPED = { url: 'https://typed.example.com/mcp' }

describe('beginning a sign-in', () => {
  it('is offered once the address asks for one, and leads to the service with PKCE, resource and the exact return', async () => {
    const w = await signInWorld()
    await w.add()
    expect(await w.state()).toBeUndefined()
    expect((await w.test()).statusCode).toBe(200)
    expect((await w.view())!.signIn).toMatchObject({
      state: 'needed',
      with: 'service',
      typesClient: false,
    })

    const address = new URL(addressOf(await w.start()))
    const asked = Object.fromEntries(address.searchParams)
    expect(address.origin + address.pathname).toBe('https://service.example.com/authorize')
    expect(asked).toMatchObject({
      ...{ response_type: 'code', code_challenge_method: 'S256', redirect_uri: RETURN },
      ...{ resource: 'https://service.example.com/mcp', scope: 'tickets.read' },
    })
    expect(asked['code_challenge']).toMatch(/^[\w-]{43}$/)
    expect(asked['state']).toMatch(/^[\w-]{43}$/)
  })

  it('needs the security password, and a client ID where the service registers nobody', async () => {
    const w = await signInWorld()
    await w.add(TYPED)
    expect((await w.start('tickets', { password: 'another password' })).statusCode).not.toBe(200)
    expect(w.services.sent).toEqual([])
    expect(refusal(await w.start())).toEqual([422, 'client_needed'])
    expect((await w.view())!.signIn).toMatchObject({ state: 'needed', typesClient: true })
    const address = addressOf(await w.start('tickets', CLIENT))
    expect((await w.back(address)).statusCode).toBe(200)
    expect((await w.view())!.signIn).toMatchObject({
      state: 'signed_in',
      clientId: CLIENT.clientId,
      clientKept: true,
    })
    expect(w.answers.join() + w.log.join()).not.toContain(CLIENT.clientSecret)
  })

  it.each<[string, (path: string) => SaidThere | undefined]>([
    [
      'another issuer than the one asked',
      (path) => about(path, { issuer: 'https://elsewhere.example.com' }),
    ],
    ['no PKCE', (path) => about(path, { code_challenge_methods_supported: undefined })],
    ['only plain PKCE', (path) => about(path, { code_challenge_methods_supported: ['plain'] })],
    [
      'a token address on the home network',
      (path) => about(path, { token_endpoint: 'https://192.168.1.2/token' }),
    ],
    [
      'a token address without https',
      (path) => about(path, { token_endpoint: 'http://service.example.com/token' }),
    ],
    [
      'a redirect',
      (path) =>
        path.startsWith('/.well-known/oauth-auth')
          ? { status: 302, headers: { location: 'https://typed.example.com/' } }
          : undefined,
    ],
  ])('stops at %s, and nobody is sent anywhere', async (_, says) => {
    const w = await signInWorld()
    await w.add()
    w.services.before = ({ path }) => says(path)
    const answer = await w.start()
    expect(refusal(answer)).toEqual([502, 'sign_in_failed'])
    expect(w.services.sent.some(({ host }) => host !== 'service.example.com')).toBe(false)
    expect(w.services.sent.some(({ path }) => path === '/register')).toBe(false)
  })
})

/** The service's description of its sign-in, with something changed. */
function about(path: string, over: object): SaidThere | undefined {
  if (path !== '/.well-known/oauth-authorization-server') return undefined
  const at = 'https://service.example.com'
  const body = {
    ...{ issuer: at, authorization_endpoint: `${at}/authorize`, token_endpoint: `${at}/token` },
    ...{ registration_endpoint: `${at}/register`, response_types_supported: ['code'] },
    ...{ code_challenge_methods_supported: ['S256'], ...over },
  }
  return { status: 200, body }
}

describe('coming back', () => {
  it('works once, in the browser that began it, at the same address, within ten minutes', async () => {
    const w = await signInWorld()
    await w.add()
    const other = { cookie: await w.pair() }
    const second = addressOf(await w.start())
    expect(refusal(await w.back(second, {}, other))).toEqual([410, 'sign_in_over'])
    // The stranger's try used it up.
    expect(refusal(await w.back(second))).toEqual([410, 'sign_in_over'])

    const late = addressOf(await w.start())
    w.pass(10 * MINUTE)
    expect(refusal(await w.back(late))).toEqual([410, 'sign_in_over'])

    const elsewhere = addressOf(await w.start())
    expect((await w.back(elsewhere, {}, { origin: 'http://localhost:8740' })).statusCode).toBe(410)
    expect(await w.state()).toBe('needed')
    const sentCodes = () => w.services.sent.filter(({ path }) => path === '/token').length
    expect(sentCodes()).toBe(0)

    const good = addressOf(await w.start())
    expect((await w.back(good)).statusCode).toBe(200)
    expect(refusal(await w.back(good))).toEqual([410, 'sign_in_over'])
    expect(sentCodes()).toBe(1)
    // The tools are there without another click.
    expect((await w.view())!.tools.map(({ name }) => name)).toEqual(['find_ticket'])
  })

  it('sends no code when another service answered, or none said who it is, or the person said no', async () => {
    const w = await signInWorld()
    await w.add()
    for (const over of [
      { iss: 'https://typed.example.com' },
      { iss: undefined },
      { code: undefined, error: 'access_denied' },
    ]) {
      const address = addressOf(await w.start())
      expect(refusal(await w.back(address, over))).toEqual([422, 'sign_in_refused'])
    }
    expect(w.services.sent.some(({ path }) => path === '/token')).toBe(false)
    expect(await w.state()).toBe('needed')
  })

  it('keeps nothing when the person signed out while the service answered, and ends that token there', async () => {
    const w = await signInWorld()
    await w.add()
    const address = addressOf(await w.start())
    w.services.before = ({ path }) => {
      if (path === '/token') w.signIns.flow.signOut('tickets')
      return undefined
    }
    expect(refusal(await w.back(address))).toEqual([409, 'conflict'])
    await w.signIns.flow.settled()
    expect([w.services.refresh.size, w.services.access.size]).toEqual([0, 0])
    expect(await w.state()).toBe('needed')
  })
})

describe('ending a sign-in', () => {
  it('signing out forgets the tokens here at once and revokes them there', async () => {
    const w = await signInWorld()
    await w.signedIn()
    expect((await w.signOut()).statusCode).toBe(204)
    expect(await w.state()).toBe('needed')
    await w.signIns.flow.settled()
    expect([w.services.refresh.size, w.services.access.size]).toEqual([0, 0])
  })

  it('signing out works while the service is away', async () => {
    const w = await signInWorld()
    await w.signedIn()
    w.services.before = () => ({ status: 503 })
    expect((await w.signOut()).statusCode).toBe(204)
    expect(await w.state()).toBe('needed')
  })

  it.each([
    ['another address', { url: 'https://typed.example.com/mcp', password: PASSWORD }],
    ['a token of its own', { auth: 'bearer', secret: 'made-up-token-1234', password: PASSWORD }],
  ])('%s signs out and revokes', async (_, body) => {
    const w = await signInWorld()
    await w.signedIn()
    expect((await w.request('PATCH', 'mcp-servers/tickets', body)).statusCode).toBe(200)
    await w.signIns.flow.settled()
    expect(w.services.refresh.size).toBe(0)
    expect(await w.view()).not.toHaveProperty('signIn')
  })

  it('a new name signs nobody out, and removing the connector does', async () => {
    const w = await signInWorld()
    await w.signedIn()
    await w.request('PATCH', 'mcp-servers/tickets', { label: 'My tickets' })
    expect(await w.state()).toBe('signed_in')
    await w.request('DELETE', 'mcp-servers/tickets', {})
    await w.signIns.flow.settled()
    expect(w.services.refresh.size).toBe(0)
    expect(w.db.sqlite.prepare('SELECT count(*) AS n FROM connector_sign_ins').get()).toEqual({
      n: 0,
    })
  })
})

it('signs in to a real server on this computer when that is ticked, and not otherwise', async () => {
  const w = await signInWorld(undefined, NODE_DEPS)
  let base = ''
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (part: Buffer) => (body += part.toString()))
    request.on('end', () => {
      // The made-up service lives at https; here it is asked over http, so its addresses are rewritten.
      const theirs = body.replaceAll(
        encodeURIComponent(base),
        encodeURIComponent('https://service.example.com'),
      )
      const said = w.services.answer({
        ...{
          host: 'service.example.com',
          method: request.method!,
          path: request.url!,
          body: theirs,
        },
        headers: request.headers as Record<string, string>,
      })
      const real = (text: string) => text.replaceAll('https://service.example.com', base)
      response.writeHead(said.status, {
        'content-type': 'application/json',
        ...Object.fromEntries(Object.entries(said.headers ?? {}).map(([k, v]) => [k, real(v)])),
      })
      response.end(said.body === undefined ? '' : real(JSON.stringify(said.body)))
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  try {
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    expect((await w.add({ url: `${base}/mcp` })).statusCode).not.toBe(201)
    expect((await w.add({ url: `${base}/mcp`, local: true, password: PASSWORD })).statusCode).toBe(
      201,
    )
    const address = addressOf(await w.start())
    expect(address.startsWith(`${base}/authorize?`)).toBe(true)
    expect(new URL(address).searchParams.get('redirect_uri')).toBe(`${HERE}/b/connectors/signed-in`)
    expect((await w.back(address)).statusCode).toBe(200)
    expect(await w.state()).toBe('signed_in')
  } finally {
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
  }
})
