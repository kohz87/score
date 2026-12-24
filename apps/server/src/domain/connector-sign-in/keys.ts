import type { ScoreDb } from '../../db/index.ts'
import { McpError, type McpErrorCode, type McpTarget } from '../../net/mcp-client.ts'
import { revokeToken, SignInError } from '../../net/oauth-client.ts'
import type { PinnedDeps } from '../../net/pinned-client.ts'
import { forgetKnownSecret } from '../../redact.ts'
import {
  localHostOf,
  mcpServerRow,
  mcpTarget,
  type McpSecrets,
  type McpServerRow,
} from '../mcp-servers/store.ts'
import { widerThan } from './google.ts'
import { renewNarrowly } from './renewal.ts'
import { accessOf, clientOf, refreshOf, type SignInSeals } from './seals.ts'
import {
  allMembers,
  memberRow,
  membersOf,
  noteTrouble,
  setRefused,
  signInRow,
  signInStateOf,
  storeRenewed,
  waitForPerson,
  type SignInRow,
} from './store.ts'

// What a connector is called with: its token as a person typed it, or the access token of its sign-in, renewed in time.
// A sign-in is renewed by one request at a time, because a service may take each refresh token only once.

/** An access token that ends sooner than this isn't used any more. */
const SPARE_MS = 60_000
/** The background renews this long before the end. */
const EARLY_MS = 5 * 60_000
/** A service that couldn't be reached is left alone this long, and so is a server that doesn't take the sign-in. */
const RETRY_MS = 60_000
/** The background asks one that refused no more often than this: a person has to change something first. */
const REFUSED_MS = 10 * 60_000
const TICK_MS = 60_000

export interface McpKey {
  target: McpTarget
  /** What must be in no answer. */
  secret: string | null
  /** The secret is the access token of a sign-in, so a new one can be had. */
  signedIn: boolean
}

export interface KeysDeps {
  db: ScoreDb
  secrets: Pick<McpSecrets, 'open'>
  seals: SignInSeals
  now(this: void): number
  net?: PinnedDeps | undefined
  /** These connectors changed. */
  changed(this: void, serverIds: readonly string[]): void
}

export type ConnectorKeys = ReturnType<typeof createConnectorKeys>

/** Without sign-ins: a connector has the token that was typed, or none. */
export const typedKeys = (secrets: Pick<McpSecrets, 'open'>): Pick<ConnectorKeys, 'withKey'> => ({
  withKey: async (row, once) => {
    const secret = secrets.open(row)
    return once({ target: mcpTarget(row, secret), secret, signedIn: false })
  },
})

export function createConnectorKeys({ db, secrets, seals, now, net, changed }: KeysDeps) {
  const queues = new Map<string, Promise<unknown>>()
  /** The last renewal that failed, for the refresh token it was tried with. */
  const failed = new Map<string, { from: string; at: number; code: McpErrorCode }>()
  /** When a server last refused a fresh token of a sign-in that others share. */
  const refusedAt = new Map<string, number>()
  let timer: NodeJS.Timeout | undefined
  const iso = (at = now()) => new Date(at).toISOString()

  const signedTarget = (row: McpServerRow, token: string): McpKey => ({
    target: { ...mcpTarget(row, null), signIn: { authorization: `Bearer ${token}` } },
    ...{ secret: token, signedIn: true },
  })
  const signInAgain = () => new McpError('sign_in', false)

  /** The stored access token, unless it is the refused one or ends within `spare`. */
  function storedToken(row: McpServerRow, spare: number, refused?: string): string | null {
    const member = memberRow(db.sqlite, row.id)
    if (!member?.accessSealed) return null
    if (member.expiresAt !== null && Date.parse(member.expiresAt) - now() <= spare) return null
    const token = accessOf(seals, member, row.url)
    return token === refused ? null : token
  }

  /** The service takes this sign-in no more: from now on a person has to do it again. */
  function end(id: string, from: string | null): void {
    const ids = membersOf(db.sqlite, id).map(({ serverId }) => serverId)
    if (db.tx((sqlite) => waitForPerson(sqlite, { id, from }, iso()))) changed(ids)
  }

  async function renewNow(serverId: string, spare: number, refused?: string): Promise<string> {
    // Read here: what waited in the queue may find that the one before it did the work, or that the person signed out.
    const server = mcpServerRow(db.sqlite, serverId)
    if (!server || signInStateOf(db.sqlite, serverId) !== 'signed_in') throw signInAgain()
    const known = storedToken(server, spare, refused)
    if (known !== null) return known
    const member = memberRow(db.sqlite, serverId)!
    const row = signInRow(db.sqlite, member.signInId)!
    const { id, service, refreshSealed } = row
    if (refreshSealed === null) {
      end(id, null)
      throw signInAgain()
    }
    const refresh = refreshOf(seals, row)
    const client = clientOf(seals, row)
    // The key file can't be read just now. That is no reason to throw the sign-in away.
    if (refresh === null || client === null || service === null)
      throw new Error('The sign-in of a connector does not open')
    const last = failed.get(id)
    if (last?.from === refreshSealed && now() - last.at < RETRY_MS)
      throw new McpError(last.code, false)
    const deps = { localHost: localHostOf(server), net }
    const sealed = (token: string) =>
      token === refresh
        ? refreshSealed
        : seals.refresh.seal({ id, tokenEndpoint: service.tokenEndpoint }, token)
    /** The sign-in stays. Whoever wants a token meanwhile hears the same. */
    const fail = (trouble: SignInRow['trouble'], from = refreshSealed): McpError => {
      const code = trouble ?? 'unreachable'
      failed.set(id, { from, at: now(), code })
      const news =
        trouble !== null &&
        db.tx((sqlite) =>
          noteTrouble(sqlite, { id, from: refreshSealed, next: from }, trouble, iso()),
        )
      if (news) changed(membersOf(db.sqlite, id).map((one) => one.serverId))
      return new McpError(code, false)
    }
    let said
    try {
      said = await renewNarrowly(
        service,
        client,
        {
          ...{ refresh, resource: member.resource ?? server.url, without: row.without },
          // One sign-in for several connectors: each gets a token for its own part only.
          scope: row.kind === 'google' ? member.scope : null,
        },
        deps,
      )
    } catch (error) {
      const code = error instanceof SignInError ? error.code : 'unreachable'
      if (code === 'ended') {
        end(id, refreshSealed)
        throw signInAgain()
      }
      const away = ['unreachable', 'unreadable', 'address'].includes(code)
      throw fail(away ? null : code === 'client' ? 'client' : 'renewal')
    }
    const { given, without } = said
    // Another refresh token than before is kept all the same, or the next renewal would fail for want of it.
    if (row.kind === 'google' && widerThan(given.scope, row.grantedScope))
      throw fail('wider', sealed(given.refresh ?? refresh))
    failed.delete(id)
    const before = accessOf(seals, member, server.url)
    const next = given.refresh ?? refresh
    const stored = db.tx((sqlite) =>
      storeRenewed(
        sqlite,
        { id, from: refreshSealed, serverId },
        {
          refreshSealed: sealed(next),
          accessSealed: seals.access.seal({ serverId, url: server.url }, given.access),
          expiresAt: given.lasts === null ? null : iso(now() + given.lasts * 1000),
          without,
        },
        iso(),
      ),
    )
    if (!stored) {
      // Signed out, moved or signed in anew while the service answered: nobody holds this token, so it ends. Not at Google
      // while somebody is signed in there: the end of one token would end the stored one too.
      const works = row.kind === 'google' && signInRow(db.sqlite, id)?.state === 'signed_in'
      if (row.revocationEndpoint && next !== refresh && !works)
        await revokeToken(row.revocationEndpoint, service, client, { token: next, kind: 'refresh_token' }, deps).catch(() => {}) // prettier-ignore
      throw signInAgain()
    }
    if (row.trouble !== null) changed(membersOf(db.sqlite, id).map((one) => one.serverId))
    if (before !== null && before !== given.access) forgetKnownSecret(before)
    if (next !== refresh) forgetKnownSecret(refresh)
    return given.access
  }

  function renew(serverId: string, spare: number, refused?: string): Promise<string> {
    const id = memberRow(db.sqlite, serverId)?.signInId
    if (id === undefined) return Promise.reject(signInAgain())
    const work = (queues.get(id) ?? Promise.resolve()).then(() =>
      renewNow(serverId, spare, refused),
    )
    const settled = work.then(
      () => undefined,
      () => undefined,
    )
    queues.set(id, settled)
    void settled.then(() => {
      if (queues.get(id) === settled) queues.delete(id)
    })
    return work
  }

  /** Fails with a `McpError` when a person has to sign in first, and with another error when a secret doesn't open. */
  async function keyOf(row: McpServerRow, refused?: string): Promise<McpKey> {
    const state = signInStateOf(db.sqlite, row.id)
    if (state === null) {
      const secret = secrets.open(row)
      return { target: mcpTarget(row, secret), secret, signedIn: false }
    }
    if (state !== 'signed_in') throw signInAgain()
    return signedTarget(
      row,
      storedToken(row, SPARE_MS, refused) ?? (await renew(row.id, SPARE_MS, refused)),
    )
  }

  /**
   * Does something with the connector's key. A token that the server refuses before doing anything is renewed, and then it is
   * tried once more. When a fresh one is refused too, a person has to sign in again; where others share the sign-in it stays,
   * as it may be this one server alone that doesn't take it.
   */
  async function withKey<T>(
    row: McpServerRow,
    once: (key: McpKey) => Promise<T>,
    wasRefused: (answer: T) => boolean,
  ): Promise<T> {
    const key = await keyOf(row)
    const answer = await once(key)
    if (!key.signedIn) return answer
    const shared = signInRow(db.sqlite, memberRow(db.sqlite, row.id)?.signInId ?? '')?.kind === 'google' // prettier-ignore
    const refuses = (is: boolean) => {
      if (is) refusedAt.set(row.id, now())
      else refusedAt.delete(row.id)
      if (db.tx((sqlite) => setRefused(sqlite, row.id, is))) changed([row.id])
    }
    if (!wasRefused(answer)) {
      if (shared) refuses(false)
      return answer
    }
    // It was just asked with a new token. One more would say no more.
    if (shared && now() - (refusedAt.get(row.id) ?? -Infinity) < RETRY_MS)
      throw new McpError('google', false)
    const next = await keyOf(row, key.secret!)
    const second = await once(next)
    if (!wasRefused(second)) {
      if (shared) refuses(false)
      return second
    }
    if (shared) {
      refuses(true)
      throw new McpError('google', false)
    }
    const member = memberRow(db.sqlite, row.id)
    // Only if nobody signed in anew meanwhile.
    if (member && accessOf(seals, member, row.url) === next.secret)
      end(member.signInId, signInRow(db.sqlite, member.signInId)!.refreshSealed)
    throw signInAgain()
  }

  /** Renews what ends soon, and says of what can't be renewed that its time is over. */
  async function tick(): Promise<void> {
    const due = allMembers(db.sqlite).filter(({ serverId, signInId, expiresAt, accessSealed }) => {
      if (signInStateOf(db.sqlite, serverId) !== 'signed_in') return false
      const row = signInRow(db.sqlite, signInId)!
      const last = failed.get(signInId)
      if (row.trouble && last?.from === row.refreshSealed && now() - last.at < REFUSED_MS)
        return false
      if (accessSealed === null) return true
      if (expiresAt === null) return false
      const lasting = row.refreshSealed !== null
      return Date.parse(expiresAt) - now() <= (lasting ? EARLY_MS : 0)
    })
    await Promise.allSettled(due.map(({ serverId }) => renew(serverId, EARLY_MS)))
  }

  return {
    keyOf,
    withKey,
    tick,
    start(): void {
      timer ??= setInterval(() => void tick().catch(() => {}), TICK_MS)
      timer.unref()
    },
    /** Resolves when no renewal is under way: a new refresh token that isn't stored would be lost. */
    async stop(): Promise<void> {
      clearInterval(timer)
      await Promise.all(queues.values())
    },
  }
}
