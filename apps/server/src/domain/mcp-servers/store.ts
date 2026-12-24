import { McpAuthSchema, type McpAuth } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { Sealer } from '../../auth/sealing.ts'
import type { McpTarget } from '../../net/mcp-client.ts'
import { registerKnownSecret, withoutSecrets } from '../../redact.ts'
import { endGrants } from '../../runtimes/score/grants.ts'

// The outside MCP servers of Score's own agents as stored (RT-runtime.md 7.5): the only SQL on `mcp_servers` and
// `mcp_server_agents` apart from the one question of tools.ts. A secret belongs to one server at one address.

export interface McpServerRow {
  id: string
  label: string
  /** As the URL parser writes it. */
  url: string
  origin: string
  local: boolean
  auth: McpAuth
  headerName: string | null
  secretSealed: string | null
}

const RowSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    url: z.string(),
    origin: z.string(),
    is_local: z.literal([0, 1]),
    auth: McpAuthSchema,
    header_name: z.string().nullable(),
    secret_sealed: z.string().nullable(),
  })
  .transform((row): McpServerRow => ({
    id: row.id,
    label: row.label,
    url: row.url,
    origin: row.origin,
    local: row.is_local === 1,
    auth: row.auth,
    headerName: row.header_name,
    secretSealed: row.secret_sealed,
  }))
const LIVE = 'SELECT * FROM mcp_servers WHERE removed_at IS NULL'

/** The server, or null when there is none or it was removed. */
export function mcpServerRow(sqlite: DatabaseSync, id: string): McpServerRow | null {
  const row = sqlite.prepare(`${LIVE} AND id = ?`).get(id)
  return row === undefined ? null : RowSchema.parse(row)
}

export const listMcpServerRows = (sqlite: DatabaseSync): McpServerRow[] =>
  sqlite
    .prepare(`${LIVE} ORDER BY id`)
    .all()
    .map((row) => RowSchema.parse(row))

/** False when the id is taken, also by a server that was removed. */
export function insertMcpServer(sqlite: DatabaseSync, row: McpServerRow, now: string): boolean {
  const { changes } = sqlite
    .prepare(
      `INSERT INTO mcp_servers
         (id, label, url, origin, is_local, auth, header_name, secret_sealed, created_at, updated_at)
       VALUES (:id, :label, :url, :origin, :local, :auth, :headerName, :secretSealed, :now, :now)
       ON CONFLICT (id) DO NOTHING`,
    )
    .run({ ...row, local: Number(row.local), now })
  return Number(changes) === 1
}

/** Writes the changed server. At another address every tool asks first again: it is another server's now. */
export function patchMcpServer(sqlite: DatabaseSync, next: McpServerRow, now: string): void {
  // Else a server that moves away and back would find its old grants alive.
  if (mcpServerRow(sqlite, next.id)?.url !== next.url) endGrants(sqlite, { serverId: next.id }, now)
  sqlite
    .prepare(
      `UPDATE mcp_server_tools SET level = 'ask', changed_at = NULL
       WHERE server_id = :id AND EXISTS (SELECT 1 FROM mcp_servers WHERE id = :id AND url <> :url)`,
    )
    .run({ id: next.id, url: next.url })
  sqlite
    .prepare(
      `UPDATE mcp_servers SET label = :label, url = :url, origin = :origin, is_local = :local,
         auth = :auth, header_name = :headerName, secret_sealed = :secretSealed, updated_at = :now
       WHERE id = :id AND removed_at IS NULL`,
    )
    .run({ ...next, local: Number(next.local), now })
}

/** The row stays without its secret: its id is taken for good. */
export function removeMcpServer(sqlite: DatabaseSync, id: string, now: string): void {
  sqlite
    .prepare(
      `UPDATE mcp_servers SET removed_at = ?, updated_at = ?, auth = 'none', header_name = NULL, secret_sealed = NULL
       WHERE id = ? AND removed_at IS NULL`,
    )
    .run(now, now, id)
}

export function setMcpAgents(
  sqlite: DatabaseSync,
  id: string,
  agentIds: readonly string[],
  now: string,
): void {
  for (const agentId of mcpAgents(sqlite, id))
    if (!agentIds.includes(agentId)) endGrants(sqlite, { agentId }, now)
  sqlite.prepare('DELETE FROM mcp_server_agents WHERE server_id = ?').run(id)
  const insert = sqlite.prepare('INSERT INTO mcp_server_agents (server_id, agent_id) VALUES (?, ?)')
  for (const agentId of new Set(agentIds)) insert.run(id, agentId)
}

export const mcpAgents = (sqlite: DatabaseSync, id: string): string[] =>
  sqlite
    .prepare('SELECT agent_id FROM mcp_server_agents WHERE server_id = ? ORDER BY agent_id')
    .all(id)
    .map((row) => z.object({ agent_id: z.string() }).parse(row).agent_id)

export interface McpSecrets {
  /** `at.origin`: the only address this secret will ever open for. */
  seal(at: { id: string; origin: string }, secret: string): string
  /** The secret of this row; null when it has none. Throws when it is there and doesn't open. */
  open(row: McpServerRow): string | null
}

export function mcpSecrets(sealer: () => Sealer): McpSecrets {
  const contextOf = (at: { id: string; origin: string }) => `mcp-secret:v1:${at.id}:${at.origin}`
  let opened: Sealer | null = null
  // Opened when first needed and kept; a failure isn't, so a repaired key file counts at once.
  const box = () => (opened ??= sealer())
  return {
    seal(at, secret) {
      registerKnownSecret(secret)
      return box().seal(secret, contextOf(at))
    },
    open(row) {
      if (row.secretSealed === null) return null
      const secret = box().unseal(row.secretSealed, contextOf(row))
      if (secret === null) throw new Error('The secret of an MCP server does not open')
      registerKnownSecret(secret)
      return secret
    },
  }
}

/** A program on this computer (`connector-programs/`): nothing is ever sent to its address. */
export const isProgram = ({ url }: Pick<McpServerRow, 'url'>): boolean => url.startsWith('program:')

/** Its host, when a person marked it as one of their own network: the only one that may be a private address. */
export const localHostOf = ({ local, url }: Pick<McpServerRow, 'local' | 'url'>): string | null =>
  local ? new URL(url).hostname : null

/** Where the calls of a server go, whole, for the card and the grant. What `mcpTarget` never sends isn't in it. */
export function mcpAddress(url: string): string {
  if (isProgram({ url })) return url
  const { origin, pathname } = new URL(url)
  return `${origin}${pathname}`
}

/** Where to call and what to sign in with, both from the same row. */
export function mcpTarget(row: McpServerRow, secret: string | null): McpTarget {
  if (isProgram(row)) throw new Error('A program has no address')
  const signIn: Record<string, string> = {}
  if (secret !== null && row.auth === 'bearer') signIn['authorization'] = `Bearer ${secret}`
  if (secret !== null && row.auth === 'header') signIn[row.headerName!.toLowerCase()] = secret
  return { origin: row.origin, path: new URL(row.url).pathname, local: row.local, signIn }
}

/**
 * How a secret can stand in a text: as it is, and as JSON writes it. The redactor knows only secrets of 16 characters and
 * more, and these may have 8, so whoever holds the secret looks for it too.
 */
const spellings = (secret: string): string[] => [secret, JSON.stringify(secret).slice(1, -1)]

export const holdsMcpSecret = (text: string, secret: string | null): boolean =>
  secret !== null && spellings(secret).some((one) => text.includes(one))

/** All of them in one look: taken out one after another, a longer one that holds a shorter one would no longer be found. */
export const withoutMcpSecrets = (text: string, secrets: readonly (string | null)[]): string =>
  withoutSecrets(
    text,
    secrets.flatMap((secret) => (secret === null ? [] : spellings(secret))),
  )
