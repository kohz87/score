import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { checkCommand } from '../../domain/engine/command-check/check.ts'
import { TOO_COMPLEX } from '../../domain/engine/command-check/score-patterns.ts'
import { readBaseline, readOverrides } from '../../domain/team-rules.ts'
import { redact } from '../../redact.ts'
import { liveGrants } from './grants.ts'
import { shownCompletely } from './tools/card.ts'
import { callDigest } from './tools/digest.ts'
import type { GateFacts } from './tools/gate-rules.ts'
import { ALWAYS_ASK } from './tools/grant-scope.ts'
import type { CheckedCall, Place } from './tools/types.ts'

// What the gate decides on, read from the database at that moment. What isn't there is null or the stricter answer.

/** The agent's right to one of Score's own tools, from the switches of RT.R3-10; null when there is no such tool. */
export type OwnRight = (sqlite: DatabaseSync, agentId: string, tool: string) => GateFacts['own']

export interface Facts extends GateFacts {
  /** The approval behind each key of `grants`. */
  approvalOf: ReadonlyMap<string, string>
}

const McpRow = z.object({
  level: z.enum(['run', 'ask', 'off']),
  origin: z.string(),
  digest: z.string(),
  ticked: z.literal([0, 1]),
})

/** `unknown`: the server or the tool is gone, or either is another one than the model was shown. */
function mcpLevel(
  sqlite: DatabaseSync,
  agentId: string,
  call: Extract<CheckedCall, { tool: 'mcp' }>,
): GateFacts['mcp'] {
  const row = sqlite
    .prepare(
      `SELECT t.level, s.origin, t.digest,
              EXISTS (SELECT 1 FROM mcp_server_agents a WHERE a.server_id = s.id AND a.agent_id = ?) AS ticked
       FROM mcp_servers s JOIN mcp_server_tools t ON t.server_id = s.id
       WHERE s.id = ? AND t.name = ? AND s.removed_at IS NULL AND t.gone_at IS NULL`,
    )
    .get(agentId, call.serverId, call.name)
  if (row === undefined) return 'unknown'
  const { level, origin, digest, ticked } = McpRow.parse(row)
  if (!ticked) return 'off'
  return origin === call.origin && digest === call.toolDigest ? level : 'unknown'
}

/** Warnings that say too little about a command to cover another one: a grant is for exactly the command on its card. */
const EXACT_ONLY: ReadonlySet<string> = new Set([TOO_COMPLEX, ...ALWAYS_ASK])

export function readFacts(
  sqlite: DatabaseSync,
  call: CheckedCall,
  place: Place,
  who: { agentId: string; sessionId: string },
  ownRight: OwnRight,
): Facts {
  const { mode, goAhead, never } = readBaseline(sqlite)
  const { withoutGoAhead, extraNever } = readOverrides(sqlite, who.agentId)
  const digest = callDigest(call, place)
  const command = call.tool === 'shell' ? checkCommand(call.command) : null
  const grants = liveGrants(sqlite, who.agentId, who.sessionId).filter(
    (grant) =>
      grant.digest === digest ||
      call.tool !== 'shell' ||
      !grant.patternKeys.some((key) => EXACT_ONLY.has(key)),
  )
  return {
    mode,
    never: [...never, ...extraNever],
    goAhead: new Set(goAhead.filter((key) => !withoutGoAhead.includes(key))),
    command,
    grants: new Set(grants.map((grant) => grant.grantKey)),
    approvalOf: new Map(grants.map((grant) => [grant.grantKey, grant.approvalId])),
    mcp: call.tool === 'mcp' ? mcpLevel(sqlite, who.agentId, call) : null,
    own: call.tool === 'own' ? ownRight(sqlite, who.agentId, call.name) : null,
    shown: shownCompletely(call, redact, command),
  }
}
