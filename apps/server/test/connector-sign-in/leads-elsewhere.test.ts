import { describe, expect, it } from 'vitest'
import { signInAddressProblem } from '../../src/net/oauth-fetch.ts'
import { addressOf, CLIENT, refusal, signInWorld } from './sign-in-helpers.ts'

// Where a sign-in leads, and which addresses it may use (findings 3, 10, 11 and 13 of the review of RT.R3-10).

const ELSEWHERE = { url: 'https://tickets.example.net/mcp' }
const TO = { host: 'service.example.com', wider: 'https://tickets.example.net/' }

describe('a sign-in that leads to another site', () => {
  it('is named before anybody leaves, with the address it is for', async () => {
    const w = await signInWorld()
    await w.add(ELSEWHERE)
    await w.test()
    expect((await w.view())!.signIn).toMatchObject({ state: 'needed', elsewhere: true, ...TO })
  })

  it('begins only for somebody who has read exactly that', async () => {
    const w = await signInWorld()
    await w.add(ELSEWHERE)
    for (const shown of [undefined, { host: null, wider: null }, { ...TO, wider: null }]) {
      const answer = await w.start('tickets', { shown })
      expect(refusal(answer)).toEqual([409, 'look_first'])
    }
    expect(w.services.sent.some(({ path }) => path === '/register')).toBe(false)
    // The page has it now, also when nobody pressed Test before.
    expect((await w.view())!.signIn).toMatchObject(TO)
    const address = addressOf(await w.start('tickets', { shown: TO }))
    expect(new URL(address).searchParams.get('resource')).toBe(TO.wider)
    expect((await w.back(address)).statusCode).toBe(200)
    expect((await w.view())!.signIn).toMatchObject({ state: 'signed_in', elsewhere: true, ...TO })
  })

  it('asks again when it leads somewhere new since then', async () => {
    const w = await signInWorld()
    await w.add()
    await w.test()
    expect((await w.view())!.signIn).toMatchObject({ elsewhere: false, wider: null })
    w.services.before = ({ path }) =>
      path === '/.well-known/oauth-protected-resource/mcp'
        ? { status: 200, body: { resource: 'https://service.example.com/mcp', authorization_servers: ['https://typed.example.com'] } }
        : undefined // prettier-ignore
    const shown = { host: 'service.example.com', wider: null }
    // One owner by the names: no line is needed.
    expect((await w.start('tickets', { ...CLIENT, shown })).statusCode).toBe(200)
    w.services.before = ({ path }) =>
      path === '/.well-known/oauth-protected-resource/mcp'
        ? { status: 200, body: { resource: 'https://service.example.com/', authorization_servers: ['https://accounts.google.com'] } }
        : undefined // prettier-ignore
    expect(refusal(await w.start('tickets', { shown }))).toEqual([409, 'look_first'])
    expect((await w.view())!.signIn).toMatchObject({
      ...{ host: 'accounts.google.com', elsewhere: true, wider: 'https://service.example.com/' },
    })
  })
})

describe('a server that greets everybody and asks at its tools', () => {
  it('is offered a sign-in like any other', async () => {
    const w = await signInWorld()
    w.services.asksLate = true
    await w.add()
    expect((await w.test()).statusCode).toBe(200)
    expect(await w.state()).toBe('needed')
    expect((await w.back(addressOf(await w.start()))).statusCode).toBe(200)
    expect((await w.view())!.tools).toHaveLength(1)
  })

  it('has the scope of its refusal asked for', async () => {
    const w = await signInWorld()
    w.services.asksLate = true
    w.services.before = ({ body }) =>
      body.includes('tools/list')
        ? { status: 401, headers: { 'www-authenticate': 'Bearer scope="tickets.all"' } }
        : undefined
    await w.add()
    const address = new URL(addressOf(await w.start()))
    expect(address.searchParams.get('scope')).toBe('tickets.all')
  })
})

describe('“on my own network”', () => {
  it.each([
    // Its own computer, by whatever port.
    ['http://192.168.1.20/token', '192.168.1.20', true],
    ['http://192.168.1.20:9000/token?tenant=a', '192.168.1.20', true],
    ['http://nas.local/token', 'nas.local', true],
    // Another one there, and this one.
    ['http://192.168.1.21/token', '192.168.1.20', false],
    ['https://192.168.1.21/token', '192.168.1.20', false],
    ['http://127.0.0.1:8740/api', '192.168.1.20', false],
    ['https://localhost/token', 'nas.local', false],
    // Elsewhere: with https alone.
    ['https://accounts.example.com/token', '192.168.1.20', true],
    ['http://accounts.example.com/token', '192.168.1.20', false],
    ['http://accounts.example.com/token', null, false],
    ['https://192.168.1.20/token', null, false],
  ])('%s from a connector on %s: %s', (address, localHost, may) => {
    expect(signInAddressProblem(address, localHost) === null).toBe(may)
  })

  it('without https only where the connector really is inside the network, whatever its name says', async () => {
    const w = await signInWorld()
    // A public address, ticked as local.
    await w.add({
      url: 'http://service.example.com/mcp',
      local: true,
      password: 'made-up password',
    })
    expect((await w.start()).statusCode).toBe(502)
    expect(w.services.sent.some(({ path }) => path.startsWith('/.well-known/'))).toBe(false)
  })

  it('a local connector’s sign-in may not send Score around the network, or anywhere without https', async () => {
    for (const endpoint of ['http://192.168.1.2/token', 'http://service.example.com/token']) {
      const w = await signInWorld()
      await w.add({ local: true, password: 'made-up password' })
      const at = 'https://service.example.com'
      w.services.before = ({ path }) =>
        path === '/.well-known/oauth-authorization-server'
          ? {
              status: 200,
              body: {
                ...{ issuer: at, authorization_endpoint: `${at}/authorize`, token_endpoint: endpoint },
                ...{ registration_endpoint: `${at}/register`, response_types_supported: ['code'] },
                code_challenge_methods_supported: ['S256'],
              },
            }
          : undefined // prettier-ignore
      expect(refusal(await w.start())).toEqual([502, 'sign_in_failed'])
      expect(w.services.sent.some(({ path }) => path === '/register')).toBe(false)
    }
  })
})
