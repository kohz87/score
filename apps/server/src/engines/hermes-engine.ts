import type { HermesPort } from '../hermes/index.ts'
import type { AgentEngine } from './registry.ts'

/**
 * Hermes as an engine. Besides the guard this is the only holder of the raw port: a run stored as Hermes's is stopped and
 * answered there even when its agent has moved to another engine since, which the guard would refuse.
 */
export function hermesEngine(raw: HermesPort, guarded: HermesPort): AgentEngine {
  return {
    engine: 'hermes',
    agents: () => guarded.listAgentDetails(),
    startRun: (req) => raw.startRun(req),
    stopRun: (req) => raw.stopRun(req),
    deliverDecision: (req) => raw.deliverDecision(req),
    answerQuestion: (req) => raw.answerQuestion(req),
    rewindSession: (req) => raw.rewindSession(req),
    get compactSession() {
      return raw.compactSession?.bind(raw)
    },
    sessionContext: async (req) => (await raw.sessionContext?.(req)) ?? null,
  }
}
