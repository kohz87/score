import type { CodingRuntime } from '../runtimes/coding/service.ts'
import type { AgentEngine } from './registry.ts'

/** The coding runtime as an engine. It starts the programs this version offers, and stops and settles the runs of every one. */
export function codingEngine(coding: CodingRuntime): AgentEngine {
  return {
    engine: 'codex',
    agents: () => coding.details(),
    startRun: (req) => coding.startRun(req),
    stopRun: (req) => coding.stopRun(req),
    // Claude Code asks before what its level doesn't allow (RT.CC-11); it has no question of another kind.
    deliverDecision: ({ approvalId, runId, requestId, choice }) =>
      Promise.resolve(coding.decide({ approvalId, runId, requestId, choice })),
    answerQuestion: (req) => Promise.resolve(coding.answerQuestion(req)),
    // It has no history to rewind: the room hides the messages in Score, and the program's session for this room is dropped,
    // so its next turn starts fresh instead of remembering what was undone.
    rewindSession: (req) => {
      if (!req.dryRun) coding.forgetRoomSession(req.sessionId, req.agentId)
      return Promise.resolve({ status: 'skipped', reason: 'no_session' })
    },
    sessionContext: (req) => Promise.resolve(coding.contextOf(req)),
    compactSession: (req) => coding.compactSession(req),
  }
}
