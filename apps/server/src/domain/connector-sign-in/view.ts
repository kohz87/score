import type { ConnectorSignIn } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { sameSite } from '../../net/same-site.ts'
import { mcpServerRow } from '../mcp-servers/store.ts'
import { rightsIn } from './google.ts'
import { memberRow, membersOf, signInRow, signInStateOf, type SignInRow } from './store.ts'

// A sign-in as the page may see it (contract section 24): no token, no secret and no part of one.

/** Whether the page that asks the person belongs to somebody else than the connector, as far as the names tell. */
export const leadsElsewhere = (serverUrl: string, host: string): boolean =>
  !sameSite(new URL(serverUrl).hostname, new URL(`https://${host}`).hostname)

/** The address a sign-in is for, when it is for more than the connector's own. A slash at the end makes no difference. */
export function widerResource(serverUrl: string, resource: string): string | null {
  const plain = (url: string) => new URL(url).href.replace(/\/$/, '')
  return plain(serverUrl) === plain(resource) ? null : resource
}

const hostOf = ({ foundHost, service }: SignInRow): string | null =>
  foundHost ?? (service && URL.canParse(service.issuer) ? new URL(service.issuer).host : null)

export function signInView(sqlite: DatabaseSync, serverId: string): ConnectorSignIn | null {
  const member = memberRow(sqlite, serverId)
  const server = member && mcpServerRow(sqlite, serverId)
  if (!member || !server) return null
  const row = signInRow(sqlite, member.signInId)!
  const { kind } = row
  const host = hostOf(row)
  const state = signInStateOf(sqlite, serverId)!
  const trouble = state !== 'signed_in' ? null : member.refused ? 'server' : row.trouble
  const used = new Set(membersOf(sqlite, row.id).flatMap(({ rights }) => rights))
  return {
    ...{ state, host, group: member.signInId, with: kind },
    // Everybody knows where a sign-in with Google leads.
    elsewhere: kind === 'service' && host !== null && leadsElsewhere(server.url, host),
    wider: row.foundFor,
    typesClient: row.typesClient,
    clientId: row.clientReturn === null ? row.clientId : null,
    clientKept: row.clientReturn === null && row.clientSecretSealed !== null,
    rights: member.rights,
    since: row.againAt ?? (row.trouble !== null && trouble === row.trouble ? row.updatedAt : null),
    trouble,
    stillCovers:
      kind === 'google' && row.state === 'signed_in'
        ? rightsIn(row.grantedScope).filter((right) => !used.has(right))
        : [],
  }
}
