import type { AgentSummary } from '@score/contract'
import type { MeterProps } from '../../routes/chat/context-meter-types.ts'

/** The coding program that runs it, when Score still offers that one. */
export const programOf = (
  agent: Pick<AgentSummary, 'runtime' | 'status'> | undefined,
): MeterProps['program'] =>
  agent?.runtime === 'claude-code' || agent?.runtime === 'codex'
    ? { runtime: agent.runtime, status: agent.status }
    : undefined
