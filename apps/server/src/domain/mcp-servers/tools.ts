import { McpToolLevelSchema, type McpTool, type McpToolLevel } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { programRow } from '../../connector-programs/store.ts'
import { isObject, MCP_MAX_TOOLS } from '../../net/mcp-client.ts'
import { withoutKnownSecrets } from '../../redact.ts'
import { endGrants } from '../../runtimes/score/grants.ts'
import { canonicalJson, sha256 } from '../../runtimes/score/tools/digest.ts'
import type { McpToolName } from '../../runtimes/score/tools/names.ts'
import type { CheckedCall } from '../../runtimes/score/tools/types.ts'
import { serversThatAsk } from './ways.ts'
import { isHeldBack } from '../connector-sign-in/google.ts'
import { signInStateOf } from '../connector-sign-in/store.ts'
import { holdsMcpSecret, isProgram, mcpAddress } from './store.ts'

// The tools a server listed last, and what the person said about each (RT-runtime.md 7.2 row 8). What a person allows is one
// digest: of the name, the description and the schema, exactly as they are stored. A model is shown less of the
// schema (tool-schema.ts).

const NAME_MAX = 128
const DESCRIPTION_MAX = 4000
const SCHEMA_MAX_BYTES = 65_536
const SCHEMA_MAX_LEVELS = 20

interface UsableTool {
  name: string
  description: string
  /** Canonical JSON. */
  schema: string
  digest: string
  saysReadOnly: boolean | null
}

function deeperThan(value: unknown, levels: number): boolean {
  if (typeof value !== 'object' || value === null) return false
  return levels === 0 || Object.values(value).some((item) => deeperThan(item, levels - 1))
}

/** One entry of the list as Score can use it, or null. Only what is stored goes into the digest. */
function readTool(entry: unknown, secret: string | null): UsableTool | null {
  if (!isObject(entry)) return null
  const { name, description: said = '', inputSchema, annotations } = entry
  if (typeof name !== 'string' || typeof said !== 'string') return null
  if (name.length < 1 || name.length > NAME_MAX) return null
  // A provider refuses the whole request over a tool whose arguments are no object.
  if (!isObject(inputSchema) || inputSchema['type'] !== 'object') return null
  if (deeperThan(inputSchema, SCHEMA_MAX_LEVELS)) return null
  const description = said.slice(0, DESCRIPTION_MAX).replace(/[\ud800-\udbff]$/, '')
  // SQLite would cut the text there, and then another tool than the one of the digest would be stored.
  if (`${name}${description}`.includes('\0')) return null
  let schema: string
  let whole: string
  try {
    schema = canonicalJson(inputSchema)
    whole = canonicalJson({ name, description, inputSchema })
  } catch {
    return null
  }
  if (Buffer.byteLength(schema) > SCHEMA_MAX_BYTES) return null
  // A name or a schema can't be shown in part, so a tool that repeats a secret isn't one Score can use.
  if (holdsMcpSecret(whole, secret) || withoutKnownSecrets(whole) !== whole) return null
  const hint = isObject(annotations) ? annotations['readOnlyHint'] : undefined
  return {
    name,
    description,
    schema,
    digest: sha256(`mcp-tool:v1\n${whole}`),
    saysReadOnly: typeof hint === 'boolean' ? hint : null,
  }
}

/** The entries Score can use. Of two with one name nobody could say which one runs, so neither counts. */
export function usableTools(listed: readonly unknown[], secret: string | null): UsableTool[] {
  const named = new Map<string, UsableTool | null>()
  for (const entry of listed.slice(0, MCP_MAX_TOOLS)) {
    const name = isObject(entry) ? entry['name'] : undefined
    if (typeof name === 'string') named.set(name, named.has(name) ? null : readTool(entry, secret))
  }
  return [...named.values()].filter((tool) => tool !== null)
}

/**
 * Stores what the server lists now. A tool that changed asks again; one the person switched off stays off, or a server could
 * switch it on by changing a word. One that isn't listed any more is marked and keeps what was said about it. Marked as changed
 * is one that loses something the person gave it: that it ran by itself, or a question answered for good (dropped by 0158).
 */
export function saveMcpTools(
  sqlite: DatabaseSync,
  serverId: string,
  tools: readonly UsableTool[],
  now: string,
): void {
  const save = sqlite.prepare(
    `INSERT INTO mcp_server_tools (server_id, name, description, input_schema, digest, read_only_hint, seen_at)
     VALUES (:serverId, :name, :description, :schema, :digest, :hint, :now)
     ON CONFLICT (server_id, name) DO UPDATE SET
       level = CASE WHEN level = 'run' AND digest <> excluded.digest THEN 'ask' ELSE level END,
       changed_at = CASE WHEN digest <> excluded.digest AND (level = 'run' OR (level = 'ask' AND EXISTS (
           SELECT 1 FROM answered_questions q
           WHERE q.server_id = mcp_server_tools.server_id AND q.tool_name = mcp_server_tools.name)))
         THEN excluded.seen_at ELSE changed_at END,
       description = excluded.description, input_schema = excluded.input_schema, digest = excluded.digest,
       read_only_hint = excluded.read_only_hint, seen_at = excluded.seen_at, gone_at = NULL`,
  )
  for (const { name, description, schema, digest, saysReadOnly } of tools)
    save.run({
      serverId,
      name,
      description,
      schema,
      digest,
      hint: saysReadOnly === null ? null : Number(saysReadOnly),
      now,
    })
  sqlite
    .prepare(
      `UPDATE mcp_server_tools SET gone_at = ? WHERE server_id = ? AND gone_at IS NULL
         AND name NOT IN (SELECT value FROM json_each(?))`,
    )
    .run(now, serverId, JSON.stringify(tools.map(({ name }) => name)))
}

const ToolRow = z
  .object({
    name: z.string(),
    description: z.string(),
    digest: z.string(),
    level: McpToolLevelSchema,
    changed_at: z.string().nullable(),
    gone_at: z.string().nullable(),
    read_only_hint: z.literal([0, 1]).nullable(),
  })
  .transform((row): McpTool => ({
    name: row.name,
    description: row.description,
    digest: row.digest,
    level: row.level,
    changed: row.changed_at !== null,
    gone: row.gone_at !== null,
    saysReadOnly: row.read_only_hint === null ? null : row.read_only_hint === 1,
  }))

export const mcpToolsOf = (sqlite: DatabaseSync, serverId: string): McpTool[] =>
  sqlite
    .prepare('SELECT * FROM mcp_server_tools WHERE server_id = ? ORDER BY name')
    .all(serverId)
    .map((row) => ToolRow.parse(row))

/** What the person says about the tool with this digest; false, and nothing changed, when the tool is another one by now. */
export function setMcpToolLevel(
  sqlite: DatabaseSync,
  at: { serverId: string; name: string; digest: string },
  level: McpToolLevel,
  now: string,
): boolean {
  const { serverId, name } = at
  const before = sqlite
    .prepare('SELECT level FROM mcp_server_tools WHERE server_id = ? AND name = ?')
    .get(serverId, name)?.['level']
  const { changes } = sqlite
    .prepare(
      `UPDATE mcp_server_tools SET level = ?, changed_at = NULL
       WHERE server_id = ? AND name = ? AND digest = ?`,
    )
    .run(level, serverId, name, at.digest)
  if (Number(changes) !== 1) return false
  // Else “Asks first” would leave a tool running on an older yes.
  if (before !== level) endGrants(sqlite, { serverId }, now)
  return true
}

/**
 * What the gate has to know about a call, read now (`GateFacts.mcp`). `unknown`: the server is gone or elsewhere, or the tool
 * isn't the one the model was shown. `off`: this agent may not use it. `sign_in`: a person has to sign in first, so nobody is
 * asked about a call that can't work.
 */
export function mcpLevel(
  sqlite: DatabaseSync,
  agentId: string,
  call: Omit<Extract<CheckedCall, { tool: 'mcp' }>, 'tool' | 'args'>,
): McpToolLevel | 'unknown' | 'sign_in' {
  const row = sqlite
    .prepare(
      `SELECT t.level, s.url, EXISTS (SELECT 1 FROM mcp_server_agents a WHERE a.server_id = s.id AND a.agent_id = ?) AS ticked
       FROM mcp_servers s JOIN mcp_server_tools t ON t.server_id = s.id
       WHERE s.id = ? AND s.removed_at IS NULL AND t.name = ? AND t.digest = ? AND t.gone_at IS NULL`,
    )
    .get(agentId, call.serverId, call.name, call.toolDigest)
  if (row === undefined) return 'unknown'
  const { level, url, ticked } = z
    .object({ level: McpToolLevelSchema, url: z.string(), ticked: z.literal([0, 1]) })
    .parse(row)
  if (mcpAddress(url) !== call.address) return 'unknown'
  // Nobody is asked about a call that can't run.
  if (waitsForApproval(sqlite, { id: call.serverId, url })) return 'unknown'
  if (ticked !== 1 || level === 'off' || isHeldBack(url, call.name)) return 'off'
  const signIn = signInStateOf(sqlite, call.serverId)
  return signIn === null || signIn === 'signed_in' ? level : 'sign_in'
}

/** The schema of the tool with this digest, as its server listed it; null: it is another one by now. */
export function mcpToolSchema(
  sqlite: DatabaseSync,
  call: Pick<Extract<CheckedCall, { tool: 'mcp' }>, 'serverId' | 'name' | 'toolDigest'>,
): unknown {
  const row = sqlite
    .prepare(
      'SELECT input_schema AS schema FROM mcp_server_tools WHERE server_id = ? AND name = ? AND digest = ? AND gone_at IS NULL',
    )
    .get(call.serverId, call.name, call.toolDigest)
  return row === undefined ? null : JSON.parse(String(row['schema']))
}

/** What the server says of the tool: whether it only reads. Null: nothing. */
export function saysReadOnly(
  sqlite: DatabaseSync,
  call: Pick<Extract<CheckedCall, { tool: 'mcp' }>, 'serverId' | 'name'>,
): boolean | null {
  const hint = sqlite
    .prepare('SELECT read_only_hint AS hint FROM mcp_server_tools WHERE server_id = ? AND name = ?')
    .get(call.serverId, call.name)?.['hint']
  return typeof hint === 'number' ? hint === 1 : null
}

/** A program that a person hasn't approved as it is now. */
export const waitsForApproval = (sqlite: DatabaseSync, at: { id: string; url: string }): boolean =>
  isProgram(at) && programRow(sqlite, at.id)?.approved !== true

export interface McpToolForModel extends McpToolName {
  description: string
  inputSchema: Record<string, unknown>
  /** The person is asked before it runs: by Score, or by the server, which did so before. */
  asks: boolean
}

/** The tools an agent may be shown: of servers that are there and ticked for it, listed and not switched off. */
export const mcpToolsFor = (sqlite: DatabaseSync, agentId: string): McpToolForModel[] => {
  const asking = serversThatAsk(sqlite)
  return sqlite
    .prepare(
      `SELECT s.id, s.url, t.name, t.digest, t.description, t.input_schema, t.level
       FROM mcp_server_agents a JOIN mcp_servers s ON s.id = a.server_id JOIN mcp_server_tools t ON t.server_id = s.id
       WHERE a.agent_id = ? AND s.removed_at IS NULL AND t.gone_at IS NULL AND t.level <> 'off'
       ORDER BY s.id, t.name`,
    )
    .all(agentId)
    .map((row) => ForModel.parse(row))
    .filter((tool) => !isHeldBack(tool.url, tool.name) && !waitsForApproval(sqlite, tool))
    .map((tool) => {
      return {
        serverId: tool.id,
        address: mcpAddress(tool.url),
        name: tool.name,
        toolDigest: tool.digest,
        description: tool.description,
        inputSchema: tool.input_schema,
        asks:
          tool.level === 'ask' ||
          (asking.has(tool.id) && !saysReadOnly(sqlite, { serverId: tool.id, name: tool.name })),
      }
    })
}
const ForModel = z.object({
  id: z.string(),
  url: z.string(),
  name: z.string(),
  digest: z.string(),
  description: z.string(),
  level: z.string(),
  input_schema: z
    .string()
    .transform((text): unknown => JSON.parse(text))
    .pipe(z.record(z.string(), z.unknown())),
})
