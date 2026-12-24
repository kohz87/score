import type { Sealer } from '../../auth/sealing.ts'
import { registerKnownSecret } from '../../redact.ts'
import type { SignInClient } from '../../net/oauth-client.ts'
import { memberRow, signInRow, type MemberRow, type SignInRow } from './store.ts'
import type { DatabaseSync } from 'node:sqlite'

// The secrets of a sign-in at rest. Each opens only for what it was sealed for: an access token for its connector at its
// address, a refresh token and a client secret for the one service that gave or took them.

export interface SignInSeals {
  access: Seal<{ serverId: string; url: string }>
  refresh: Seal<{ id: string; tokenEndpoint: string }>
  client: Seal<{ id: string; issuer: string }>
}
export interface Seal<At> {
  seal(at: At, secret: string): string
  /** Null when it doesn't open: another place's, another computer's, or changed. */
  open(at: At, sealed: string): string | null
}

export function signInSeals(sealer: () => Sealer): SignInSeals {
  const make = <At>(contextOf: (at: At) => string): Seal<At> => ({
    seal(at, secret) {
      registerKnownSecret(secret)
      return sealer().seal(secret, contextOf(at))
    },
    open(at, sealed) {
      const secret = sealer().unseal(sealed, contextOf(at))
      if (secret !== null) registerKnownSecret(secret)
      return secret
    },
  })
  return {
    access: make(({ serverId, url }) => `connector-access:v1:${serverId}:${url}`),
    refresh: make(({ id, tokenEndpoint }) => `connector-refresh:v1:${id}:${tokenEndpoint}`),
    client: make(({ id, issuer }) => `connector-client:v1:${id}:${issuer}`),
  }
}

/** The client as it is sent to its service, or null when there is none or its secret doesn't open. */
export function clientOf(seals: SignInSeals, row: SignInRow): SignInClient | null {
  if (row.clientId === null || row.service === null) return null
  if (row.clientSecretSealed === null) return { id: row.clientId, secret: null }
  const secret = seals.client.open(
    { id: row.id, issuer: row.service.issuer },
    row.clientSecretSealed,
  )
  return secret === null ? null : { id: row.clientId, secret }
}
export const refreshOf = (seals: SignInSeals, row: SignInRow): string | null =>
  row.refreshSealed === null || row.service === null
    ? null
    : seals.refresh.open(
        { id: row.id, tokenEndpoint: row.service.tokenEndpoint },
        row.refreshSealed,
      )
export const accessOf = (seals: SignInSeals, member: MemberRow, url: string): string | null =>
  member.accessSealed === null
    ? null
    : seals.access.open({ serverId: member.serverId, url }, member.accessSealed)

/** Opens everything once, so that the redactor knows it before the first request. */
export function learnSecrets(
  sqlite: DatabaseSync,
  seals: SignInSeals,
  servers: readonly { id: string; url: string }[],
): void {
  for (const { id, url } of servers) {
    const member = memberRow(sqlite, id)
    const row = member && signInRow(sqlite, member.signInId)
    if (!member || !row) continue
    accessOf(seals, member, url)
    refreshOf(seals, row)
    clientOf(seals, row)
  }
}
