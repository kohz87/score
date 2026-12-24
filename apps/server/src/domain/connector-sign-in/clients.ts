import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../db/index.ts'
import { sameIssuer, type SignInClient, type SignInService } from '../../net/oauth-client.ts'
import { clientOf, type SignInSeals } from './seals.ts'
import { setClient, signInRow } from './store.ts'

// Who Score is at a service: a client that it registered itself, or that a person made there and typed.

/** A client that isn't stored yet. It is once a sign-in with it came back: until then the one before stays in use. */
export interface NewClient {
  client: SignInClient
  /** The return address it was registered with; null: a person typed it. */
  returnTo: string | null
  /** When the service forgets it, in milliseconds; null: never. */
  until: number | null
}

export function createClients({
  db,
  seals,
  now,
}: {
  db: ScoreDb
  seals: SignInSeals
  now(this: void): number
}) {
  return {
    /** The stored client, if it is one for this service that may come back to this address. */
    stored(id: string, issuer: string, returnTo: string): SignInClient | null {
      const row = signInRow(db.sqlite, id)
      if (!row?.service || !sameIssuer(row.service.issuer, issuer)) return null
      if (row.clientReturn !== null && row.clientReturn !== returnTo) return null
      // The service forgot the one it registered. Another is made; one that was typed is a person's to look at.
      if (row.clientReturn !== null && row.trouble === 'client') return null
      if (row.clientUntil !== null && Date.parse(row.clientUntil) <= now()) return null
      return clientOf(seals, row)
    },
    /** In the transaction that stores what the service gave it. */
    keep(
      sqlite: DatabaseSync,
      id: string,
      service: SignInService,
      { client, returnTo, until }: NewClient,
    ): void {
      setClient(
        sqlite,
        id,
        {
          ...{ service, revocationEndpoint: service.revocationEndpoint, clientId: client.id },
          clientSecretSealed:
            client.secret === null
              ? null
              : seals.client.seal({ id, issuer: service.issuer }, client.secret),
          clientReturn: returnTo,
          clientUntil: until === null ? null : new Date(until).toISOString(),
        },
        new Date(now()).toISOString(),
      )
    },
  }
}
