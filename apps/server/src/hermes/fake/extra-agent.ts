import type { AgentSummary } from '@score/contract'

/** The one agent that fake mode still has on the made-up Hermes, with SCORE_FAKE_HERMES=1 (until RT.R7-12). */
export function extraFakeAgents(): AgentSummary[] {
  return [
    {
      ...{ id: 'keeper', name: 'keeper', role: 'Still runs on Hermes' },
      style: { color: '#2F6BFF', shape: 'hexagon' },
      ...{ status: 'idle', activity: null, served: true },
      model: { id: 'fake-model', label: 'Demo model' },
    },
  ]
}
