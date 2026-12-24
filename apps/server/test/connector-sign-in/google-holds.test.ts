import { describe, expect, it } from 'vitest'
import { mcpServerRow } from '../../src/domain/mcp-servers/store.ts'
import { MCP_SAID } from '../../src/net/mcp-client.ts'
import { addressOf, CLIENT, MINUTE, refusal, signInWorld } from './sign-in-helpers.ts'

// One sign-in for two connectors, which one server, one tick or one mistyped secret must not end (findings 4 to 9 and 14 of the
// review of RT.R3-10). What Google really says to these requests nobody could look up, so the made-up one plays every answer.

const ALL = ['gmail.read', 'gmail.drafts', 'calendar.read']
async function google(rights = ALL) {
  const w = await signInWorld()
  expect((await w.back(addressOf(await w.google(rights, CLIENT)))).statusCode).toBe(200)
  const key = (id = 'gmail') => w.signIns.keys.keyOf(mcpServerRow(w.db.sqlite, id)!)
  const signIn = async (id = 'gmail') => (await w.view(id))!.signIn!
  const renewals = () =>
    w.services.sent
      .filter(({ body }) => body.includes('grant_type=refresh_token'))
      .map(({ body }) => new URLSearchParams(body))
  w.services.sent.splice(0)
  return { w, key, signIn, renewals }
}
type Google = Awaited<ReturnType<typeof google>>
const states = async ({ w }: Google) => [await w.state('gmail'), await w.state('google-calendar')]
const BOTH = ['signed_in', 'signed_in']

describe('how a renewal is asked for', () => {
  const answers = [undefined, 'named', 'invalid_request'] as const
  const cases = answers.flatMap((scope) => answers.map((resource) => [scope, resource] as const))
  it.each(cases)('scope refused: %s, resource refused: %s', async (scope, resource) => {
    const one = await google()
    const { w, key, renewals } = one
    w.services.refuses = {
      ...(scope && { scope: scope === 'named' ? 'invalid_scope' : scope }),
      ...(resource && { resource: resource === 'named' ? 'invalid_target' : resource }),
    }
    w.pass(60 * MINUTE)
    expect((await key()).secret).toMatch(/^made-up-access-/)
    const tries = renewals()
    // Each part is left out once at most, and what was refused isn't sent again.
    expect(tries.length).toBeLessThanOrEqual(3)
    const last = tries.at(-1)!
    if (scope) expect(last.has('scope')).toBe(false)
    if (resource) expect(last.has('resource')).toBe(false)
    if (scope !== 'invalid_request') expect(last.has('scope')).toBe(scope === undefined)
    // The next one goes the way that worked at once.
    await key('google-calendar')
    expect(renewals()).toHaveLength(tries.length + 1)
    expect([...renewals().at(-1)!.keys()]).toEqual([...last.keys()])
    expect(await states(one)).toEqual(BOTH)
  })

  it('takes what is within the ticks, and nothing wider', async () => {
    const one = await google()
    const { w, key, signIn } = one
    const mail = 'https://www.googleapis.com/auth/gmail'
    w.pass(60 * MINUTE)
    // Asked for Gmail's part, given all that was ticked: that is what the person allowed.
    const calendar = ['calendarlist.readonly', 'events.freebusy', 'events.readonly']
    w.services.gives = [
      ...[`${mail}.readonly`, `${mail}.compose`],
      ...calendar.map((name) => `https://www.googleapis.com/auth/calendar.${name}`),
    ].join(' ')
    const { secret } = await key()
    w.pass(60 * MINUTE)
    w.services.gives = `${mail}.readonly ${mail}.modify`
    await expect(key()).rejects.toMatchObject({ code: 'wider' })
    expect(w.services.access.has(secret!)).toBe(true)
    expect(await signIn()).toMatchObject({ state: 'signed_in', trouble: 'wider' })
    w.services.gives = null
    w.pass(MINUTE)
    await key()
    expect((await signIn()).trouble).toBeNull()
  })

  it('refuses a sign-in that comes back with more than was ticked', async () => {
    const w = await signInWorld()
    const address = addressOf(await w.google(['gmail.read'], CLIENT))
    const read = 'https://www.googleapis.com/auth/gmail.readonly'
    const answer = await w.back(address, {}, {}, { allowed: `${read} https://mail.google.com/` })
    expect(refusal(answer)).toEqual([422, 'sign_in_refused'])
    expect(await w.state('gmail')).toBe('needed')
  })
})

describe('only the word that the sign-in is over ends it', () => {
  it.each([
    ['invalid_client', 'client'],
    ['unauthorized_client', 'client'],
    ['access_denied', 'renewal'],
    ['invalid_scope', 'renewal'],
  ])('%s keeps it, and the page says “%s”', async (error, trouble) => {
    const one = await google()
    const { w, key, signIn, renewals } = one
    w.pass(60 * MINUTE)
    w.services.before = ({ path }) =>
      path === '/token' ? { status: 400, body: { error } } : undefined
    await expect(key()).rejects.toMatchObject({ code: trouble, message: MCP_SAID[trouble as 'client'] })
    expect(await signIn()).toMatchObject({ state: 'signed_in', trouble })
    expect(await states(one)).toEqual(BOTH)
    // It isn't asked every minute what it has just refused.
    const asked = renewals().length
    w.pass(2 * MINUTE)
    await w.signIns.keys.tick()
    expect(renewals()).toHaveLength(asked)
    w.services.before = () => undefined
    expect((await key()).secret).toMatch(/^made-up-access-/)
    expect((await signIn()).trouble).toBeNull()
  }) // prettier-ignore

  it('invalid_grant ends it, for both', async () => {
    const one = await google()
    one.w.services.refresh.clear()
    one.w.pass(60 * MINUTE)
    await expect(one.key()).rejects.toMatchObject({ code: 'sign_in' })
    expect(await states(one)).toEqual(['again', 'again'])
  })

  it('a single service that doesn’t take the client keeps its sign-in too', async () => {
    const w = await signInWorld()
    await w.signedIn()
    w.pass(60 * MINUTE)
    w.services.before = ({ path }) =>
      path === '/token' ? { status: 401, body: { error: 'invalid_client' } } : undefined
    expect((await w.test()).body).toContain('refused the client ID')
    expect((await w.view())!.signIn).toMatchObject({ state: 'signed_in', trouble: 'client' })
  })
})

it('a client that Score registered and the service forgot is made anew, a typed one isn’t', async () => {
  const w = await signInWorld()
  await w.signedIn()
  w.pass(60 * MINUTE)
  w.services.before = ({ path }) =>
    path === '/token' ? { status: 401, body: { error: 'invalid_client' } } : undefined
  await w.test()
  w.services.before = () => undefined
  const registered = () => w.services.sent.filter(({ path }) => path === '/register').length
  const before = registered()
  expect((await w.back(addressOf(await w.start()))).statusCode).toBe(200)
  expect(registered()).toBe(before + 1)
  expect((await w.view())!.signIn).toMatchObject({ state: 'signed_in', trouble: null })
})

describe('a second sign-in that comes to nothing', () => {
  it('revokes nothing while the first one works', async () => {
    const one = await google()
    const { w, key } = one
    const again = async () => addressOf(await w.google(['calendar.read']))
    expect(refusal(await w.back(await again(), {}, {}, { allowed: 'openid' }))).toEqual([
      ...[422, 'sign_in_refused'],
    ])
    await w.signIns.flow.settled()
    expect(w.services.sent.some(({ path }) => path === '/revoke')).toBe(false)
    w.pass(60 * MINUTE)
    expect((await key()).secret).toMatch(/^made-up-access-/)
    expect(await states(one)).toEqual(BOTH)
  })

  it.each([
    ['the same ID with a mistyped secret', { ...CLIENT, clientSecret: 'made-up-client-mistyped' }],
    ['another ID', { clientId: 'another.apps.example', clientSecret: 'made-up-client-secret-2' }],
  ])('leaves the stored client in use: %s', async (_, typed) => {
    const one = await google()
    const { w, key, signIn } = one
    const address = addressOf(await w.google(ALL, typed))
    expect(await states(one)).toEqual(BOTH)
    const answer = await w.back(address, typed.clientId === CLIENT.clientId ? {} : { error: 'access_denied', code: undefined }) // prettier-ignore
    expect(answer.statusCode).not.toBe(200)
    expect((await signIn()).clientId).toBe(CLIENT.clientId)
    w.pass(60 * MINUTE)
    expect((await key()).secret).toMatch(/^made-up-access-/)
  })

  it('takes the new client once it came back, and only then', async () => {
    const { w, key, signIn } = await google()
    const typed = { clientId: 'another.apps.example', clientSecret: 'made-up-client-secret-2' }
    expect((await w.back(addressOf(await w.google(ALL, typed)))).statusCode).toBe(200)
    expect((await signIn()).clientId).toBe(typed.clientId)
    w.pass(60 * MINUTE)
    expect((await key()).secret).toMatch(/^made-up-access-/)
  })
})

describe('one server that doesn’t take the sign-in', () => {
  it('says so with the likely cause, asks for no new token each time, and the other goes on', async () => {
    const one = await google()
    const { w, signIn, renewals } = one
    w.services.shut.add('gmailmcp.googleapis.com')
    const answer = await w.test('gmail')
    expect(answer.statusCode).toBe(502)
    expect(answer.body).toContain('Google’s server refused the sign-in')
    expect(answer.body).toContain('Use this client for an AI-powered agent')
    expect(await states(one)).toEqual(BOTH)
    expect((await signIn()).trouble).toBe('server')
    expect((await signIn('google-calendar')).trouble).toBeNull()
    expect((await w.test('google-calendar')).statusCode).toBe(200)
    const asked = renewals().length
    expect((await w.test('gmail')).statusCode).toBe(502)
    expect(renewals()).toHaveLength(asked)
    // Somebody turned it on: it works without a new sign-in.
    w.services.shut.clear()
    expect((await w.test('gmail')).statusCode).toBe(200)
    expect((await signIn()).trouble).toBeNull()
  })
})

describe('what is left of a sign-in', () => {
  it('is said when one of the two connectors is removed, until a sign-in with less', async () => {
    const { w, signIn } = await google()
    expect((await signIn()).stillCovers).toEqual([])
    await w.request('DELETE', 'mcp-servers/google-calendar', {})
    expect((await signIn()).stillCovers).toEqual(['calendar.read'])
    expect((await w.back(addressOf(await w.google(['gmail.read'])))).statusCode).toBe(200)
    expect((await signIn()).stillCovers).toEqual([])
    expect((await signIn()).rights).toEqual(['gmail.read'])
  })
})
