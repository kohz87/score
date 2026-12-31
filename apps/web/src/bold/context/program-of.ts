import type { AgentSummary } from '@score/contract'
import type { MeterProps } from '../../routes/chat/context-meter-types.ts'
import { agentCan } from '../agent-page/engine-sections.ts'
import { offersCompact } from '../direct-only.ts'

/** What the meter needs to know of an agent that a coding program with a plan of its own runs: one that can compact also tells its size. */
export const programOf = (
  agent: Pick<AgentSummary, 'engine' | 'runtime' | 'status'> | undefined,
): MeterProps['program'] =>
  agent && agentCan(agent, 'quota')
    ? { tellsSize: offersCompact(agent), status: agent.status }
    : undefined
