import type { AgentSummary } from '@score/contract'
import type { Draft } from './workflow-model-types.ts'

const canStart = (agent: AgentSummary) => !agent.runtime || agent.runtime === 'hermes'

/** The agent a new step is given: the first that needs nothing accepted to run, else the first there is. */
export const firstAgentId = (agents: readonly AgentSummary[]): string =>
  (agents.find(canStart) ?? agents[0])?.id ?? ''

/** What the Designer shows a team with no workflow yet: one that works as it stands, unsaved until the person saves it. */
export function exampleDraft(agents: readonly AgentSummary[]): Draft {
  const writer = firstAgentId(agents)
  const checker = agents.filter(canStart).find((agent) => agent.id !== writer)?.id ?? writer
  const step = { kind: 'agent', retries: 0, onFailure: 'fail_run' } as const
  return {
    name: 'Release notes',
    description: 'Write the notes, check them, then ask you.',
    inputs: [{ name: 'changes', label: 'What changed', required: true, maxChars: 4000 }],
    nodes: [
      {
        ...step,
        id: 'write',
        label: 'Write the notes',
        agentId: writer,
        instruction:
          'Write release notes from these changes: {{inputs.changes}}\nSay what is new for people, how to upgrade, and what was fixed.',
      },
      {
        ...step,
        id: 'check',
        label: 'Check the notes',
        agentId: checker,
        instruction:
          'Check these notes against the changes and list anything wrong or missing: {{nodes.write.output}}\nThe changes: {{inputs.changes}}',
      },
      {
        id: 'approve',
        kind: 'gate',
        label: 'You approve the notes',
        question:
          'Are these notes ready? {{nodes.write.output}}\nThe check said: {{nodes.check.output}}',
        onReject: 'stop_run',
      },
      { id: 'done', kind: 'end', label: 'Done' },
    ],
    edges: [
      { id: 'e1', from: 'write', port: 'ok', to: 'check' },
      { id: 'e2', from: 'check', port: 'ok', to: 'approve' },
      { id: 'e3', from: 'approve', port: 'ok', to: 'done' },
    ],
  }
}
