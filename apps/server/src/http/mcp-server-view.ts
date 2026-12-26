import { McpServerSchema, type McpServer, type McpTool } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import type { ConnectorPrograms } from '../connector-programs/programs.ts'
import { signInView } from '../domain/connector-sign-in/view.ts'
import { answeredOf } from '../domain/mcp-servers/answered.ts'
import { holdsMcpSecret, mcpAgents, type McpServerRow } from '../domain/mcp-servers/store.ts'
import { mcpToolsOf } from '../domain/mcp-servers/tools.ts'
import { listScoreAgents } from '../domain/score-agents/store.ts'
import { HttpError } from '../errors.ts'
import { withoutKnownSecrets } from '../redact.ts'

// What everybody who may look sees of a connector, and what must not get into it.

const badRequest = (status: number, message: string) =>
  new HttpError(status, 'bad_request', message)

export function labelOf(label: string): string {
  // SQLite would keep neither as sent: a NUL ends the text, half a surrogate pair becomes another character.
  if (!/^[^\p{Cc}\p{Zl}\p{Zp}\p{Cs}]+$/u.test(label))
    throw badRequest(400, 'The name has to be one line of ordinary characters.')
  return label
}
/** Everybody who may look sees these, so a secret pasted into one of them must not get that far. */
export function assertNoSecretIn(texts: readonly string[], secret: string | null = null): void {
  if (texts.some((text) => withoutKnownSecrets(text) !== text))
    throw badRequest(422, 'This holds one of your keys. A secret goes only into its own field.')
  if (texts.some((text) => holdsMcpSecret(text, secret)))
    throw badRequest(
      422,
      'This is part of the server’s name, address or tools, so it can’t be a secret.',
    )
}

// A key that Score learned of later can stand in a text that was stored before.
export const shownTool = (tool: McpTool): McpTool => ({
  ...tool,
  description: withoutKnownSecrets(tool.description),
})

export function mcpServerView(
  sqlite: DatabaseSync,
  row: McpServerRow,
  programs: Pick<ConnectorPrograms, 'view'> | undefined,
): McpServer {
  const agents = new Set(listScoreAgents(sqlite).map(({ id }) => id))
  const signIn = signInView(sqlite, row.id)
  const program = programs?.view(sqlite, row.id)
  return McpServerSchema.parse({
    id: row.id,
    label: withoutKnownSecrets(row.label),
    url: withoutKnownSecrets(row.url).replaceAll('[redacted]', 'redacted'),
    local: row.local,
    auth: row.auth,
    headerName: row.headerName,
    hasSecret: row.secretSealed !== null,
    agentIds: mcpAgents(sqlite, row.id).filter((id) => agents.has(id)),
    tools: mcpToolsOf(sqlite, row.id).map(shownTool),
    answered: answeredOf(sqlite, row.id),
    ...(signIn && { signIn }),
    ...(program && { program }),
  })
}
