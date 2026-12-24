import type { ScoreDb } from '../../db/index.ts'
import { revokeToken, type SignInClient, type TokenService } from '../../net/oauth-client.ts'
import type { PinnedDeps } from '../../net/pinned-client.ts'
import { endGrants } from '../../runtimes/score/grants.ts'
import { localHostOf, mcpServerRow } from '../mcp-servers/store.ts'
import { accessOf, clientOf, refreshOf, type SignInSeals } from './seals.ts'
import { forgetTokens, memberRow, membersOf, signInRow } from './store.ts'

// How a sign-in ends (RT.R3-10): here at once, and then at the service, which nobody waits for.

export interface EndingDeps {
  db: ScoreDb
  seals: SignInSeals
  now(this: void): number
  net?: PinnedDeps | undefined
  changed(this: void, serverIds: readonly string[]): void
  /** Starts that haven't come back yet count no more. */
  forgetStarts(this: void, id: string): void
}

export function createEnding({ db, seals, now, net, changed, forgetStarts }: EndingDeps) {
  const revoking = new Set<Promise<void>>()
  /** Counts the times a sign-in was ended, so that a return that was under way then brings nothing. */
  const ended = new Map<string, number>()

  function revoke(
    row: { revocationEndpoint: string | null; service: TokenService | null },
    client: SignInClient | null,
    tokens: { refresh: string | null; access: string | null },
    localHost: string | null,
  ): void {
    const token = tokens.refresh ?? tokens.access
    if (!row.revocationEndpoint || !row.service || !client || token === null) return
    const kind = tokens.refresh === null ? 'access_token' : 'refresh_token'
    const work = revokeToken(
      row.revocationEndpoint,
      row.service,
      client,
      { token, kind },
      { localHost, net },
    )
      .catch(() => {})
      .finally(() => revoking.delete(work))
    revoking.add(work)
  }
  function over(id: string): void {
    ended.set(id, (ended.get(id) ?? 0) + 1)
    forgetStarts(id)
  }
  /** What there is to revoke, read before it is forgotten. */
  function tokensOf(serverId: string) {
    const member = memberRow(db.sqlite, serverId)
    const row = member && signInRow(db.sqlite, member.signInId)
    const server = mcpServerRow(db.sqlite, serverId)
    if (!member || !row || !server) return null
    const tokens = { refresh: refreshOf(seals, row), access: accessOf(seals, member, server.url) }
    return { row, revoke: () => revoke(row, clientOf(seals, row), tokens, localHostOf(server)) }
  }

  return {
    revoke,
    times: (id: string) => ended.get(id) ?? 0,
    /** Forgets the tokens here at once, and tells the service. Google's connectors share one sign-in, so it ends for all. */
    signOut(serverId: string): void {
      const held = tokensOf(serverId)
      if (!held) return
      const { id } = held.row
      const ids = membersOf(db.sqlite, id).map((member) => member.serverId)
      over(id)
      const at = new Date(now()).toISOString()
      db.tx((sqlite) => {
        forgetTokens(sqlite, id, at)
        for (const one of ids) endGrants(sqlite, { serverId: one }, at)
      })
      changed(ids)
      held.revoke()
    },
    /**
     * Before a change of the connector. Call the answer after it: when the change ended the sign-in, its tokens end too. One
     * that others still use stays, and goes on covering what it did (`stillCovers`).
     */
    leaving(serverId: string): () => void {
      const held = tokensOf(serverId)
      return () => {
        if (!held || memberRow(db.sqlite, serverId)) return
        if (signInRow(db.sqlite, held.row.id)) return
        over(held.row.id)
        held.revoke()
      }
    },
    /** Resolves when no service is being told of an end any more. */
    settled: async (): Promise<void> => void (await Promise.all(revoking)),
  }
}
