import { describe, expect, it } from 'vitest'
import { MCP_SAID } from '../../src/net/mcp-client.ts'
import { mcpServerRow } from '../../src/domain/mcp-servers/store.ts'
import {
  addressOf,
  CLIENT,
  MINUTE,
  refusal,
  signInWorld,
  type SignInWorld,
} from './sign-in-helpers.ts'

const renewals = (w: SignInWorld) =>
  w.services.sent.filter(({ body }) => body.includes('grant_type=refresh_token'))
const key = (w: SignInWorld, id = 'tickets') => w.signIns.keys.keyOf(mcpServerRow(w.db.sqlite, id)!)
const updates = (w: SignInWorld) =>
  w.db.sqlite.prepare("SELECT data FROM events WHERE type = 'connector.updated'").all().length
/** Events are written after the answer. */
const settled = () => new Promise((done) => setTimeout(done, 5))

describe('renewing', () => {
  it('asks the service once, however many calls and ticks want a token at the same time', async () => {
    const w = await signInWorld()
    await w.signedIn()
    w.pass(60 * MINUTE)
    const tokens = await Promise.all(
      [...Array(6).keys()].map((n) => (n === 3 ? w.signIns.keys.tick() : key(w))),
    )
    expect(renewals(w)).toHaveLength(1)
    expect(new Set(tokens.filter((one) => one !== undefined).map((one) => one.secret)).size).toBe(1)
    // The refresh token was replaced; the next renewal takes the new one.
    w.pass(60 * MINUTE)
    await key(w)
    expect(renewals(w)).toHaveLength(2)
    expect(renewals(w)[0]!.body).not.toBe(renewals(w)[1]!.body)
  })

  it('happens in the background before the token ends, and names the connector it is for', async () => {
    const w = await signInWorld()
    await w.signedIn()
    w.pass(54 * MINUTE)
    await w.signIns.keys.tick()
    expect(renewals(w)).toHaveLength(0)
    w.pass(2 * MINUTE)
    await w.signIns.keys.tick()
    expect(renewals(w)).toHaveLength(1)
    expect(new URLSearchParams(renewals(w)[0]!.body).get('resource')).toBe(
      'https://service.example.com/mcp',
    )
  })

  it('keeps the sign-in while the service is away, and leaves it alone for a minute', async () => {
    const w = await signInWorld()
    await w.signedIn()
    w.pass(60 * MINUTE)
    w.services.before = ({ path }) => (path === '/token' ? { status: 503 } : undefined)
    await expect(key(w)).rejects.toMatchObject({ code: 'unreachable' })
    await expect(key(w)).rejects.toMatchObject({ code: 'unreachable' })
    expect(renewals(w)).toHaveLength(1)
    expect(await w.state()).toBe('signed_in')
    w.services.before = () => undefined
    w.pass(MINUTE)
    expect((await key(w)).secret).toMatch(/^made-up-access-/)
  })

  it('says “Sign in again” once when the service refuses, asks it no more, and a new sign-in ends that', async () => {
    const w = await signInWorld()
    await w.signedIn()
    w.services.refresh.clear()
    w.services.access.clear()
    w.pass(60 * MINUTE)
    await settled()
    const before = updates(w)
    await Promise.all([w.signIns.keys.tick(), w.signIns.keys.tick()])
    await expect(key(w)).rejects.toMatchObject({ code: 'sign_in', message: MCP_SAID.sign_in })
    await w.signIns.keys.tick()
    await settled()
    expect(renewals(w)).toHaveLength(1)
    expect(updates(w) - before).toBe(1)
    const { signIn } = (await w.view())!
    expect(signIn).toMatchObject({ state: 'again', since: new Date(w.time.now).toISOString() })
    expect((await w.test()).body).toContain('Sign in again first.')
    expect((await w.back(addressOf(await w.start()))).statusCode).toBe(200)
    expect((await w.view())!.signIn).toMatchObject({ state: 'signed_in', since: null })
  })

  it('takes a new token when the server refuses the old one early, and tries once more', async () => {
    const w = await signInWorld()
    await w.signedIn()
    w.services.access.clear()
    expect((await w.test()).statusCode).toBe(200)
    expect(renewals(w)).toHaveLength(1)
    // It refuses fresh ones too: a person has to look.
    w.services.before = ({ path }) => (path.startsWith('/mcp') ? { status: 401 } : undefined)
    expect((await w.test()).statusCode).toBe(502)
    expect(await w.state()).toBe('again')
  })

  it('stores nothing when the person signed out while the service answered, and ends the new token', async () => {
    const w = await signInWorld()
    await w.signedIn()
    w.pass(60 * MINUTE)
    let after: Promise<void> | undefined
    w.services.before = ({ path, body }) => {
      if (path === '/token' && body.includes('refresh_token') && !after) {
        after = Promise.resolve()
        w.signIns.flow.signOut('tickets')
      }
      return undefined
    }
    await expect(key(w)).rejects.toMatchObject({ code: 'sign_in' })
    await w.signIns.stop()
    expect(await w.state()).toBe('needed')
    expect(w.services.refresh.size).toBe(0)
  })
})

describe('Google', () => {
  const ALL = ['gmail.read', 'gmail.drafts', 'calendar.read']
  const signedIn = async (rights = ALL, allowed?: string) => {
    const w = await signInWorld()
    const address = addressOf(await w.google(rights, CLIENT))
    const answer = await w.back(address, {}, {}, allowed === undefined ? {} : { allowed })
    return { w, address: new URL(address), answer }
  }

  it('signs in once for mail and calendar with the scopes that are ticked, and each gets a token of its own', async () => {
    const { w, address, answer } = await signedIn()
    expect(answer.json()).toEqual({ ids: ['gmail', 'google-calendar'] })
    expect(address.origin).toBe('https://accounts.google.com')
    const asked = Object.fromEntries(address.searchParams)
    expect(asked).toMatchObject({
      access_type: 'offline',
      prompt: 'consent',
      code_challenge_method: 'S256',
    })
    const short = (scope: string) =>
      scope
        .split(' ')
        .map((one) => one.split('/').at(-1))
        .sort()
    expect(short(asked['scope']!)).toEqual([
      ...['calendar.calendarlist.readonly', 'calendar.events.freebusy', 'calendar.events.readonly'],
      ...['gmail.compose', 'gmail.readonly'],
    ])
    // The narrow token of each connector goes to its own server, and the wide one of the return to none.
    for (const { host, token } of w.bearers()) expect(w.services.access.get(token)!.host).toBe(host)
    const [mail, days] = [await key(w, 'gmail'), await key(w, 'google-calendar')]
    expect(w.services.access.get(mail.secret!)!.scope).not.toContain('calendar')
    expect(w.services.access.get(days.secret!)!.scope).not.toContain('gmail')
    expect((await w.view('gmail'))!.url).toBe('https://gmailmcp.googleapis.com/mcp/v1self')
    expect((await w.view('gmail'))!.signIn).toMatchObject({
      rights: ['gmail.read', 'gmail.drafts'],
      group: 'google:',
    })
  })

  it('keeps what was allowed at Google, not what was ticked here', async () => {
    const { w, answer } = await signedIn(ALL, 'https://www.googleapis.com/auth/gmail.readonly')
    expect(answer.json()).toEqual({ ids: ['gmail'] })
    expect((await w.view('gmail'))!.signIn!.rights).toEqual(['gmail.read'])
    expect(await w.state('google-calendar')).toBe('needed')
    const none = await signedIn(['calendar.read'], 'openid')
    expect(refusal(none.answer)).toEqual([422, 'sign_in_refused'])
    await none.w.signIns.flow.settled()
    expect(none.w.services.refresh.size).toBe(0)
  })

  it('needs the client ID with its secret, once', async () => {
    const w = await signInWorld()
    expect(refusal(await w.google(ALL))).toEqual([422, 'client_needed'])
    expect(refusal(await w.google(ALL, { clientId: CLIENT.clientId }))).toEqual([
      422,
      'client_needed',
    ])
    addressOf(await w.google(ALL, CLIENT))
    addressOf(await w.google(ALL))
  })

  it('ends for both at once, and removing one leaves the other', async () => {
    const { w } = await signedIn()
    await w.request('DELETE', 'mcp-servers/google-calendar', {})
    await w.signIns.flow.settled()
    expect(await w.state('gmail')).toBe('signed_in')
    expect(w.services.refresh.size).toBe(1)
    // Its id is taken for good, so the next one gets another.
    expect((await w.back(addressOf(await w.google(ALL)))).json()).toEqual({
      ids: ['gmail', 'google-calendar-2'],
    })
    await w.signOut('gmail')
    expect([await w.state('gmail'), await w.state('google-calendar-2')]).toEqual([
      'needed',
      'needed',
    ])
  })
})
