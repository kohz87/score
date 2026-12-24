import type { AgentSummary } from '@score/contract'

/** The made-up provider of the team, and its model. */
export const TEAM_PROVIDER = 'demo'
export const TEAM_MODEL = 'fake-large'

export function exampleAgents(): AgentSummary[] {
  return [
    { id: 'lead', role: 'Leads the team', color: '#6B4EFF', shape: 'circle-dot' },
    { id: 'builder', role: 'Builds features', color: '#19C39A', shape: 'triangle' },
    { id: 'reviewer', role: 'Reviews changes', color: '#FFB61E', shape: 'diamond' },
    { id: 'designer', role: 'Designs interfaces', color: '#FF6B8A', shape: 'square' },
  ].map(({ id, role, color, shape }) => ({
    id,
    name: id,
    role,
    style: { color, shape: shape as AgentSummary['style']['shape'] },
    status: 'idle',
    activity: null,
    model: { id: 'fake-model', label: 'Demo model' },
    served: true,
  }))
}
