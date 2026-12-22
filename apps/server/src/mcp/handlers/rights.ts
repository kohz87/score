import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../errors.ts'
import { redactValue } from '../../redact.ts'
import { mcpAccessState, type McpAgentState } from '../access.ts'
import type { Caller } from './types.ts'

// What an agent may do with Score's own tools, and how a refusal reads: the same for both ways in (RT.R3-10).

export function assertSwitches(state: McpAgentState, writes: boolean): void {
  if (!state.enabled)
    throw new HttpError(403, 'mcp_off', 'MCP access is turned off for this agent in Score')
  if (writes && !state.writesEnabled)
    throw new HttpError(
      403,
      'mcp_writes_off',
      'Writing through MCP is turned off for this agent in Score. Read tools still work.',
    )
}

/** For the moment of the write itself: a switch, the agent or the turn may have changed while the call waited. */
export function assertMayWrite(sqlite: DatabaseSync, caller: Caller): void {
  assertSwitches(mcpAccessState(sqlite, caller.agentId), true)
  if (caller.via === 'engine') caller.assertOpen(sqlite)
}

/**
 * The details (the current etag of a conflict, retryAfterSeconds) are what the agent needs to act, as on the bridge path; only
 * the error's own typed payload, redacted, never a stack.
 */
export const refusalText = (error: HttpError): string =>
  error.details === undefined
    ? `${error.code}: ${error.message}`
    : `${error.code}: ${error.message}\n${JSON.stringify({ details: redactValue(error.details) })}`
