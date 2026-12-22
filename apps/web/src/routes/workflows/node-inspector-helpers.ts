import type { AgentSummary, BranchCondition } from '@score/contract'
import { agentCan } from '../../bold/agent-page/engine-sections.ts'

export function conditionKey(when: BranchCondition): string {
  return when.kind === 'verdict'
    ? `verdict:${when.is}`
    : when.kind === 'outcome'
      ? `outcome:${when.is}`
      : 'output_contains'
}

export function conditionFrom(key: string, current: BranchCondition): BranchCondition {
  if (key === 'verdict:passed') return { kind: 'verdict', is: 'passed' }
  if (key === 'verdict:changes_requested') return { kind: 'verdict', is: 'changes_requested' }
  if (key === 'outcome:succeeded') return { kind: 'outcome', is: 'succeeded' }
  if (key === 'outcome:failed') return { kind: 'outcome', is: 'failed' }
  return { kind: 'output_contains', text: current.kind === 'output_contains' ? current.text : '' }
}

/**
 * Why an agent can't take a step, or null when it can. The engine's `worker` capability decides; Claude Code has no engine
 * any more and can where the server still runs it, which the server says itself (turned-off.ts).
 */
export function refusalFor(agent: Pick<AgentSummary, 'engine' | 'runtime'>): string | null {
  return agentCan(agent, 'worker') || agent.runtime === 'claude-code'
    ? null
    : 'can’t take workflow steps'
}
