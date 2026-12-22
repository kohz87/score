import type { DatabaseSync } from 'node:sqlite'
import { checkCommand } from '../../domain/engine/command-check/check.ts'
import { mcpLevel } from '../../domain/mcp-servers/tools.ts'
import { readBaseline, readOverrides } from '../../domain/team-rules.ts'
import { redact } from '../../redact.ts'
import { liveGrants } from './grants.ts'
import { shownCompletely } from './tools/card.ts'
import type { GateFacts } from './tools/gate-rules.ts'
import type { CheckedCall } from './tools/types.ts'

// What the gate decides on, read from the database at that moment. What isn't there is null or the stricter answer.

/** The agent's right to one of Score's own tools, from the switches of RT.R3-10; null when there is no such tool. */
export type OwnRight = (sqlite: DatabaseSync, agentId: string, tool: string) => GateFacts['own']

export interface Facts extends GateFacts {
  /** The approval behind each key of `grants`. */
  approvalOf: ReadonlyMap<string, string>
}

export function readFacts(
  sqlite: DatabaseSync,
  call: CheckedCall,
  who: { agentId: string; sessionId: string },
  ownRight: OwnRight,
): Facts {
  const { mode, goAhead, never } = readBaseline(sqlite)
  const { withoutGoAhead, extraNever } = readOverrides(sqlite, who.agentId)
  const grants = liveGrants(sqlite, who.agentId, who.sessionId)
  const command = call.tool === 'shell' ? checkCommand(call.command) : null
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
