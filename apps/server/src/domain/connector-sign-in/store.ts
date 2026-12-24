import { GoogleRightSchema, type GoogleRight } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { TokenService } from '../../net/oauth-client.ts'

// The sign-ins of connectors as stored (RT.R3-10): the only SQL on `connector_sign_ins` and `connector_sign_in_servers`.
// The database itself drops a connector's place in one when its address changes, it gets a token or it is removed (0144).

export const GOOGLE = 'google:'

export interface SignInRow {
  id: string
  kind: 'service' | 'google'
  state: 'needed' | 'signed_in' | 'again'
  service: TokenService | null
  revocationEndpoint: string | null
  /** The service registers nobody, so a person types the client. */
  typesClient: boolean
  clientId: string | null
  clientSecretSealed: string | null
  /** The return address the client was registered with; null: a person typed it. */
  clientReturn: string | null
  clientUntil: string | null
  refreshSealed: string | null
  againAt: string | null
  updatedAt: string
  /** The host of the page that asks the person, as it was found last. */
  foundHost: string | null
  /** The address the sign-in is for, when that is another than the connector's. */
  foundFor: string | null
  /** All that the person allowed, in the service's words. */
  grantedScope: string | null
  /** What the service doesn't take in a renewal. */
  without: readonly RenewalPart[]
  trouble: 'client' | 'renewal' | 'wider' | null
}
export type RenewalPart = 'scope' | 'resource'
export interface MemberRow {
  serverId: string
  signInId: string
  resource: string | null
  scope: string | null
  rights: GoogleRight[]
  /** The person allowed something for it in the sign-in there is now. */
  granted: boolean
  accessSealed: string | null
  expiresAt: string | null
  /** This one server doesn't take the sign-in, which holds for the others. */
  refused: boolean
}

const text = z.string().nullable()
const SignIn = z
  .object({
    ...{ id: z.string(), kind: z.enum(['service', 'google']) },
    state: z.enum(['needed', 'signed_in', 'again']),
    ...{ issuer: text, token_endpoint: text, revocation_endpoint: text, token_auth: text },
    ...{ types_client: z.literal([0, 1]), client_id: text, client_secret_sealed: text },
    ...{ client_return: text, client_until: text, refresh_sealed: text, again_at: text },
    updated_at: z.string(),
    ...{ found_host: text, found_for: text, granted_scope: text },
    renewal_without: z.enum(['', 'scope', 'resource', 'scope resource']),
    trouble: z.enum(['client', 'renewal', 'wider']).nullable(),
  })
  .transform((row): SignInRow => ({
    ...{ id: row.id, kind: row.kind, state: row.state },
    service:
      row.issuer === null || row.token_endpoint === null
        ? null
        : {
            issuer: row.issuer,
            tokenEndpoint: row.token_endpoint,
            tokenAuth: (row.token_auth ?? '').split(' ').filter(Boolean),
          },
    revocationEndpoint: row.revocation_endpoint,
    typesClient: row.types_client === 1,
    ...{ clientId: row.client_id, clientSecretSealed: row.client_secret_sealed },
    ...{ clientReturn: row.client_return, clientUntil: row.client_until },
    ...{ refreshSealed: row.refresh_sealed, againAt: row.again_at },
    updatedAt: row.updated_at,
    ...{ foundHost: row.found_host, foundFor: row.found_for, grantedScope: row.granted_scope },
    without: (['scope', 'resource'] as const).filter((part) => row.renewal_without.includes(part)),
    trouble: row.trouble,
  }))
const Member = z
  .object({
    ...{ server_id: z.string(), sign_in_id: z.string(), resource: text, scope: text },
    rights: z
      .string()
      .transform((value): unknown => JSON.parse(value))
      .pipe(z.array(GoogleRightSchema)),
    ...{ granted: z.literal([0, 1]), access_sealed: text, expires_at: text },
    refused: z.literal([0, 1]),
  })
  .transform((row): MemberRow => ({
    ...{ serverId: row.server_id, signInId: row.sign_in_id, resource: row.resource },
    ...{ scope: row.scope, rights: row.rights, granted: row.granted === 1 },
    ...{ accessSealed: row.access_sealed, expiresAt: row.expires_at, refused: row.refused === 1 },
  }))

export function signInRow(sqlite: DatabaseSync, id: string): SignInRow | null {
  const row = sqlite.prepare('SELECT * FROM connector_sign_ins WHERE id = ?').get(id)
  return row === undefined ? null : SignIn.parse(row)
}
export function memberRow(sqlite: DatabaseSync, serverId: string): MemberRow | null {
  const row = sqlite
    .prepare('SELECT * FROM connector_sign_in_servers WHERE server_id = ?')
    .get(serverId)
  return row === undefined ? null : Member.parse(row)
}
export const membersOf = (sqlite: DatabaseSync, signInId: string): MemberRow[] =>
  sqlite
    .prepare('SELECT * FROM connector_sign_in_servers WHERE sign_in_id = ? ORDER BY server_id')
    .all(signInId)
    .map((row) => Member.parse(row))
export const allMembers = (sqlite: DatabaseSync): MemberRow[] =>
  sqlite
    .prepare('SELECT * FROM connector_sign_in_servers ORDER BY server_id')
    .all()
    .map((row) => Member.parse(row))

/** Whether this connector takes a sign-in, and whether somebody has to do it first. Null: it takes none. */
export function signInStateOf(
  sqlite: DatabaseSync,
  serverId: string,
): 'signed_in' | 'needed' | 'again' | null {
  const member = memberRow(sqlite, serverId)
  if (!member) return null
  const { state, kind } = signInRow(sqlite, member.signInId)!
  // Of Google's connectors one may have nothing ticked: then there is nothing to renew for it either.
  if (kind === 'google' && member.rights.length === 0) return 'needed'
  return state === 'signed_in' && !member.granted ? 'needed' : state
}

/** The connector takes a sign-in from now on. Repeated, it changes nothing but what is known of the service. */
export function joinSignIn(
  sqlite: DatabaseSync,
  {
    serverId,
    id,
    kind,
    typesClient,
  }: Pick<SignInRow, 'id' | 'kind' | 'typesClient'> & { serverId: string },
  now: string,
): void {
  sqlite
    .prepare(
      `INSERT INTO connector_sign_ins (id, kind, types_client, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET types_client = excluded.types_client, updated_at = excluded.updated_at`,
    )
    .run(id, kind, Number(typesClient), now)
  sqlite
    .prepare(
      `INSERT INTO connector_sign_in_servers (server_id, sign_in_id) VALUES (?, ?) ON CONFLICT (server_id) DO NOTHING`,
    )
    .run(serverId, id)
}

/** Where its sign-in leads, for the person to read before they go there. */
export function setFound(
  sqlite: DatabaseSync,
  id: string,
  { host, wider }: { host: string; wider: string | null },
): void {
  sqlite
    .prepare('UPDATE connector_sign_ins SET found_host = ?, found_for = ? WHERE id = ?')
    .run(host, wider, id)
}

/** The client Score is at this service. One for another service, or another client, ends the sign-in that was there. */
export function setClient(
  sqlite: DatabaseSync,
  id: string,
  client: Pick<SignInRow, 'clientId' | 'clientSecretSealed' | 'clientReturn' | 'clientUntil'> & {
    service: TokenService
    revocationEndpoint: string | null
  },
  now: string,
): void {
  const { service } = client
  sqlite
    .prepare(
      `UPDATE connector_sign_ins SET state = 'needed', refresh_sealed = NULL, again_at = NULL, trouble = NULL
       WHERE id = :id AND (issuer IS NOT :issuer OR client_id IS NOT :clientId)`,
    )
    .run({ id, issuer: service.issuer, clientId: client.clientId })
  sqlite
    .prepare(
      `UPDATE connector_sign_ins SET issuer = :issuer, token_endpoint = :tokenEndpoint, token_auth = :tokenAuth,
         revocation_endpoint = :revocation, client_id = :clientId, client_secret_sealed = :secret,
         client_return = :returnTo, client_until = :until, updated_at = :now
       WHERE id = :id`,
    )
    .run({
      ...{ id, issuer: service.issuer, tokenEndpoint: service.tokenEndpoint },
      ...{ tokenAuth: service.tokenAuth.join(' '), revocation: client.revocationEndpoint },
      ...{ clientId: client.clientId, secret: client.clientSecretSealed },
      ...{ returnTo: client.clientReturn, until: client.clientUntil, now },
    })
}

export interface GrantedMember {
  serverId: string
  resource: string
  scope: string | null
  rights: readonly GoogleRight[]
  accessSealed: string | null
  expiresAt: string | null
}
/** Signed in: exactly these connectors, each with its own access token at most. */
export function storeSignIn(
  sqlite: DatabaseSync,
  id: string,
  {
    refreshSealed,
    grantedScope,
    members,
  }: {
    refreshSealed: string | null
    grantedScope: string | null
    members: readonly GrantedMember[]
  },
  now: string,
): void {
  sqlite
    .prepare(
      `UPDATE connector_sign_in_servers SET granted = 0, access_sealed = NULL, expires_at = NULL,
         refused = 0, rights = '[]' WHERE sign_in_id = ?`,
    )
    .run(id)
  sqlite
    .prepare(
      `UPDATE connector_sign_ins SET state = 'signed_in', refresh_sealed = ?, granted_scope = ?, renewal_without = '',
         trouble = NULL, again_at = NULL, updated_at = ? WHERE id = ?`,
    )
    .run(refreshSealed, grantedScope, now, id)
  const put = sqlite.prepare(
    `UPDATE connector_sign_in_servers SET granted = 1, resource = :resource, scope = :scope, rights = :rights,
       access_sealed = :accessSealed, expires_at = :expiresAt WHERE server_id = :serverId AND sign_in_id = :id`,
  )
  // Named one by one: SQLite refuses a field it doesn't know, and what comes in may carry more.
  for (const { serverId, resource, scope, rights, accessSealed, expiresAt } of members)
    put.run({
      ...{ serverId, resource, scope, accessSealed, expiresAt, id },
      rights: JSON.stringify(rights),
    })
}

/** A renewed token, only while the sign-in it was renewed from is still the stored one. */
export function storeRenewed(
  sqlite: DatabaseSync,
  { id, from, serverId }: { id: string; from: string; serverId: string },
  next: {
    refreshSealed: string
    accessSealed: string
    expiresAt: string | null
    without: readonly RenewalPart[]
  },
  now: string,
): boolean {
  const { changes } = sqlite
    .prepare(
      `UPDATE connector_sign_ins SET refresh_sealed = ?, renewal_without = ?, trouble = NULL, updated_at = ?
       WHERE id = ? AND state = 'signed_in' AND refresh_sealed = ?
         AND EXISTS (SELECT 1 FROM connector_sign_in_servers WHERE server_id = ? AND sign_in_id = id AND granted = 1)`,
    )
    .run(next.refreshSealed, next.without.join(' '), now, id, from, serverId)
  if (Number(changes) !== 1) return false
  sqlite
    .prepare(
      'UPDATE connector_sign_in_servers SET access_sealed = ?, expires_at = ? WHERE server_id = ?',
    )
    .run(next.accessSealed, next.expiresAt, serverId)
  return true
}

/**
 * The sign-in is still there and can't be renewed as it is. `next` is the refresh token to go on with, which a service may have
 * replaced all the same. True when that is news to the page.
 */
export function noteTrouble(
  sqlite: DatabaseSync,
  { id, from, next = from }: { id: string; from: string; next?: string },
  trouble: NonNullable<SignInRow['trouble']>,
  now: string,
): boolean {
  const before = signInRow(sqlite, id)
  const news = before?.trouble !== trouble
  const { changes } = sqlite
    .prepare(
      `UPDATE connector_sign_ins SET trouble = ?, refresh_sealed = ?, updated_at = ?
       WHERE id = ? AND state = 'signed_in' AND refresh_sealed = ?`,
    )
    .run(trouble, next, news ? now : before.updatedAt, id, from)
  return news && Number(changes) === 1
}

/** Whether this one server takes the sign-in. True when that changed. */
export function setRefused(sqlite: DatabaseSync, serverId: string, refused: boolean): boolean {
  const { changes } = sqlite
    .prepare(
      'UPDATE connector_sign_in_servers SET refused = :refused WHERE server_id = :serverId AND granted = 1 AND refused <> :refused',
    )
    .run({ refused: Number(refused), serverId })
  return Number(changes) === 1
}

/** The service takes the sign-in no more. False when it is another one by now: then nothing changes. */
export function waitForPerson(
  sqlite: DatabaseSync,
  { id, from }: { id: string; from: string | null },
  now: string,
): boolean {
  const { changes } = sqlite
    .prepare(
      `UPDATE connector_sign_ins SET state = 'again', refresh_sealed = NULL, trouble = NULL, again_at = ?, updated_at = ?
       WHERE id = ? AND state = 'signed_in' AND refresh_sealed IS ?`,
    )
    .run(now, now, id, from)
  return Number(changes) === 1
}

/** Signed out: no token is left. The client stays, so that signing in again needs no new one. */
export function forgetTokens(sqlite: DatabaseSync, id: string, now: string): void {
  sqlite
    .prepare(
      `UPDATE connector_sign_ins SET state = 'needed', refresh_sealed = NULL, again_at = NULL, trouble = NULL, granted_scope = NULL, updated_at = ? WHERE id = ?`,
    )
    .run(now, id)
}
