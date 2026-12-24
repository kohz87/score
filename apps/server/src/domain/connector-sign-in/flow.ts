import type { GoogleRight } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import type { ScoreDb } from '../../db/index.ts'
import { mcpChallenge } from '../../net/mcp-client.ts'
import {
  exchangeCode,
  findService,
  findSignIn,
  registerScore,
  pageHost,
  sameIssuer,
  signInPage,
  type FoundSignIn,
  type GivenTokens,
  type SignInClient,
  type SignInService,
} from '../../net/oauth-client.ts'
import type { PinnedDeps } from '../../net/pinned-client.ts'
import {
  insertMcpServer,
  localHostOf,
  mcpServerRow,
  mcpTarget,
  type McpServerRow,
} from '../mcp-servers/store.ts'
import { createClients, type NewClient } from './clients.ts'
import { createEnding } from './ending.ts'
import {
  allowedRights,
  GOOGLE_CONNECTORS,
  GOOGLE_ISSUER,
  GOOGLE_LASTING,
  rightsFor,
  scopesOf,
  servicesOf,
  widerThan,
} from './google.ts'
import { createPending, type PendingKey } from './pending.ts'
import type { SignInSeals } from './seals.ts'
import {
  GOOGLE,
  joinSignIn,
  memberRow,
  membersOf,
  setFound,
  signInRow,
  storeSignIn,
} from './store.ts'
import { leadsElsewhere, widerResource } from './view.ts'

// Signing in and out (RT.R3-10). A sign-in is one paired browser, one return address, one service and one use; what it brings
// is stored only while the connectors it was for are still the same.

export type FlowProblem =
  /** The service registers nobody: a person has to type a client. */
  | 'needs_client'
  /** Over, used, or begun in another browser. */
  | 'over'
  /** The person, or the service, said no. */
  | 'said_no'
  /** Another service answered than the one that was asked. */
  | 'other_service'
  /** The connector changed while the person was away. */
  | 'changed'
  /** The service gave nothing that lasts, and this sign-in needs it. */
  | 'not_lasting'
  /** Nothing that was ticked was allowed. */
  | 'nothing_allowed'
  /** More was given than the person ticked. */
  | 'wider'
  /** It leads to another site, or is for more, than the person has read. */
  | 'look'
export class FlowError extends Error {
  override readonly name = 'FlowError'
  readonly code: FlowProblem
  constructor(code: FlowProblem) {
    super(`Sign-in: ${code}`)
    this.code = code
  }
}

export interface Visitor {
  browser: string
  /** Score's own return address in this browser. */
  returnTo: string
}
interface PendingMember {
  serverId: string
  url: string
  resource: string
  scope: string | null
  rights: GoogleRight[]
}
interface Pending extends PendingKey {
  kind: 'service' | 'google'
  localHost: string | null
  service: SignInService
  client: SignInClient
  /** The same client, when it is stored only once this sign-in came back. */
  made: NewClient | null
  /** The client that was stored when the person left. */
  before: { clientId: string | null; tokenEndpoint: string | null }
  verifier: string
  members: PendingMember[]
}
type TypedClient = SignInClient | null
/** What the page told the person of where the sign-in leads. */
export interface Shown {
  host: string | null
  wider: string | null
}

export interface FlowDeps {
  db: ScoreDb
  seals: SignInSeals
  now(this: void): number
  net?: PinnedDeps | undefined
  changed(this: void, serverIds: readonly string[]): void
}

export function createSignInFlow({ db, seals, now, net, changed }: FlowDeps) {
  const pending = createPending<Pending>(now)
  const clients = createClients({ db, seals, now })
  const ending = createEnding({ db, seals, now, net, changed, forgetStarts: pending.forget })
  const iso = () => new Date(now()).toISOString()

  const clientNow = (id: string): Pending['before'] => {
    const row = signInRow(db.sqlite, id)
    return { clientId: row?.clientId ?? null, tokenEndpoint: row?.service?.tokenEndpoint ?? null }
  }
  const typedNow = (client: SignInClient): NewClient => ({ client, returnTo: null, until: null })
  /** One that was typed or made for a start that hasn't come back, so that a second start needs no other. */
  function waitingClient(id: string, issuer: string, who: Visitor): NewClient | null {
    const one = pending.find(id, who)
    if (!one?.made || !sameIssuer(one.service.issuer, issuer)) return null
    return one.made.until !== null && one.made.until <= now() ? null : one.made
  }

  /** What is kept for the return, and the address the person goes to. */
  async function leaveFor(
    one: Omit<Pending, 'verifier' | 'before'>,
    scope: string | null,
    extra: Readonly<Record<string, string>> = {},
  ): Promise<string> {
    const state = pending.newState()
    const { address, verifier } = await signInPage(one.service, {
      ...{ clientId: one.client.id, returnTo: one.returnTo, state, scope, extra },
      // One name only: a service that knows several parameters of a kind as an error would refuse two.
      resource: one.members[0]!.resource,
    })
    pending.put(state, { ...one, verifier, before: clientNow(one.signInId) })
    return address
  }

  const discover = async (row: McpServerRow) => {
    const deps = { localHost: localHostOf(row), net }
    const challenge = await mcpChallenge(mcpTarget(row, null), new AbortController().signal, net)
    return { asks: challenge !== null, found: await findSignIn(row.url, challenge, deps) }
  }
  const leads = (
    row: McpServerRow,
    { service, resource }: Pick<FoundSignIn, 'service' | 'resource'>,
  ) => ({
    host: pageHost(service),
    wider: widerResource(row.url, resource),
  })
  const same = (row: McpServerRow | null, url: string) => row?.url === url && row.auth === 'none'

  /** After a 401: whether this connector takes a sign-in. If so it says from now on that one is needed. */
  async function offer(row: McpServerRow): Promise<boolean> {
    let found
    try {
      found = await discover(row)
    } catch {
      return false
    }
    if (!found.asks) return false
    const typesClient = found.found.service.registrationEndpoint === null
    return db.tx((sqlite) => {
      if (!same(mcpServerRow(sqlite, row.id), row.url)) return false
      joinSignIn(sqlite, { serverId: row.id, id: row.id, kind: 'service', typesClient }, iso())
      setFound(sqlite, row.id, leads(row, found.found))
      return true
    })
  }

  /**
   * Begins the sign-in of one connector. Answers with the service's page. Where that is another site, or the sign-in is for
   * more than this connector, the person must have read so first.
   */
  async function start(
    row: McpServerRow,
    who: Visitor,
    typed: TypedClient,
    shown: Shown | null,
  ): Promise<string> {
    const { found } = await discover(row)
    const { service, resource, scope } = found
    const { id } = row
    const to = leads(row, found)
    db.tx((sqlite) => {
      if (!same(mcpServerRow(sqlite, id), row.url)) throw new FlowError('changed')
      const typesClient = service.registrationEndpoint === null
      joinSignIn(sqlite, { serverId: id, id, kind: 'service', typesClient }, iso())
      setFound(sqlite, id, to)
    })
    const read = shown?.host === to.host && shown.wider === to.wider
    if (!read && (to.wider !== null || leadsElsewhere(row.url, to.host))) {
      changed([id])
      throw new FlowError('look')
    }
    const localHost = localHostOf(row)
    const stored = typed ? null : clients.stored(id, service.issuer, who.returnTo)
    let made = typed ? typedNow(typed) : stored ? null : waitingClient(id, service.issuer, who)
    if (!stored && !made && service.registrationEndpoint !== null) {
      const ask = { returnTo: who.returnTo, scope }
      const { until, ...client } = await registerScore(service, ask, { localHost, net })
      made = { client, returnTo: who.returnTo, until }
    }
    const client = stored ?? made?.client
    if (!client) throw new FlowError('needs_client')
    return leaveFor(
      {
        ...{ ...who, signInId: id, kind: 'service', localHost, service, client, made },
        members: [{ serverId: id, url: row.url, resource, scope, rights: [] }],
      },
      scope,
    )
  }

  /** The connector for one of Google's services, made when it isn't there. */
  function googleConnector(
    sqlite: DatabaseSync,
    service: keyof typeof GOOGLE_CONNECTORS,
  ): McpServerRow {
    const { id, label, url } = GOOGLE_CONNECTORS[service]
    for (const { serverId } of membersOf(sqlite, GOOGLE)) {
      const row = mcpServerRow(sqlite, serverId)
      if (row?.url === url) return row
    }
    // The id of a connector that was removed can't be used again.
    for (let n = 1; n < 1000; n += 1) {
      const row: McpServerRow = {
        ...{
          id: n === 1 ? id : `${id}-${n}`,
          label,
          url,
          origin: new URL(url).origin,
          local: false,
        },
        ...{ auth: 'none', headerName: null, secretSealed: null },
      }
      if (!insertMcpServer(sqlite, row, iso())) continue
      joinSignIn(sqlite, { serverId: row.id, id: GOOGLE, kind: 'google', typesClient: true }, iso())
      return row
    }
    throw new FlowError('changed')
  }

  /** Begins one sign-in at Google for everything that is ticked. */
  async function startGoogle(
    rights: readonly GoogleRight[],
    who: Visitor,
    typed: TypedClient,
  ): Promise<string> {
    const stored = typed ? null : clients.stored(GOOGLE, GOOGLE_ISSUER, who.returnTo)
    const made = typed ? typedNow(typed) : stored ? null : waitingClient(GOOGLE, GOOGLE_ISSUER, who)
    const known = stored ?? made?.client
    // Google takes this kind of client only with its secret.
    if (!known || known.secret === null) throw new FlowError('needs_client')
    const service = await findService(GOOGLE_ISSUER, { localHost: null, net })
    const members = db.tx((sqlite) => {
      const rows = servicesOf(rights).map((name) => ({ name, row: googleConnector(sqlite, name) }))
      return rows.map(({ name, row }): PendingMember => {
        const own = rightsFor(rights, name)
        return {
          ...{ serverId: row.id, url: row.url, resource: row.url },
          ...{ rights: own, scope: scopesOf(own).join(' ') },
        }
      })
    })
    changed(members.map(({ serverId }) => serverId))
    return leaveFor(
      {
        ...{ ...who, signInId: GOOGLE, kind: 'google', localHost: null },
        ...{ service, client: known, made, members },
      },
      members.map(({ scope }) => scope).join(' '),
      GOOGLE_LASTING,
    )
  }

  /** What each connector gets of what the service gave. */
  function shares(one: Pending, given: GivenTokens) {
    if (one.kind === 'service')
      return one.members.map((member) => ({
        ...member,
        accessSealed: seals.access.seal(member, given.access),
        expiresAt: given.lasts === null ? null : new Date(now() + given.lasts * 1000).toISOString(),
      }))
    // This access token would open all of them, so none gets it: each is given its own at the first renewal.
    return one.members.flatMap((member) => {
      const rights = allowedRights(member.rights, given.scope)
      if (rights.length === 0) return []
      return [
        {
          ...member,
          rights,
          scope: scopesOf(rights).join(' '),
          accessSealed: null,
          expiresAt: null,
        },
      ]
    })
  }

  /** The person is back. Answers with the connectors that are signed in now. */
  async function finish(
    who: Visitor,
    back: {
      state: string
      code?: string | undefined
      error?: string | undefined
      iss?: string | undefined
    },
  ): Promise<string[]> {
    // Used up before anything else happens: a second return finds nothing.
    const one = pending.take(back.state, who)
    if (!one) throw new FlowError('over')
    const { service, client, signInId: id, localHost } = one
    if (back.iss === undefined ? service.saysIssuer : !sameIssuer(back.iss, service.issuer))
      throw new FlowError('other_service')
    if (back.error !== undefined || back.code === undefined) throw new FlowError('said_no')
    const times = ending.times(id)
    const given = await exchangeCode(
      service,
      client,
      {
        code: back.code,
        verifier: one.verifier,
        returnTo: one.returnTo,
        resource: one.members[0]!.resource,
      },
      { localHost, net },
    )
    try {
      if (one.kind === 'google' && given.refresh === null) throw new FlowError('not_lasting')
      const members = shares(one, given)
      if (members.length === 0) throw new FlowError('nothing_allowed')
      const asked = one.members.map(({ scope }) => scope).join(' ')
      if (one.kind === 'google' && widerThan(given.scope, asked)) throw new FlowError('wider')
      db.tx((sqlite) => {
        const unchanged =
          ending.times(id) === times &&
          signInRow(sqlite, id) !== null &&
          isDeepStrictEqual(clientNow(id), one.before) &&
          one.members.every(
            ({ serverId, url }) =>
              same(mcpServerRow(sqlite, serverId), url) &&
              memberRow(sqlite, serverId)?.signInId === id,
          )
        if (!unchanged) throw new FlowError('changed')
        if (one.made) clients.keep(sqlite, id, service, one.made)
        const refreshSealed =
          given.refresh === null
            ? null
            : seals.refresh.seal({ id, tokenEndpoint: service.tokenEndpoint }, given.refresh)
        const grantedScope = given.scope ?? (one.kind === 'google' ? asked : null)
        storeSignIn(sqlite, id, { refreshSealed, grantedScope, members }, iso())
      })
      changed(membersOf(db.sqlite, id).map(({ serverId }) => serverId))
      return members.map(({ serverId }) => serverId)
    } catch (error) {
      // At Google the end of one token takes the permission from all of the client's, also from the stored one, which works.
      const works = signInRow(db.sqlite, id)?.state === 'signed_in'
      if (!(one.kind === 'google' && works))
        ending.revoke(
          { service, revocationEndpoint: service.revocationEndpoint },
          client,
          given,
          localHost,
        )
      throw error
    }
  }

  return {
    offer,
    start,
    startGoogle,
    finish,
    signOut: ending.signOut,
    leaving: ending.leaving,
    settled: ending.settled,
  }
}
export type SignInFlow = ReturnType<typeof createSignInFlow>
