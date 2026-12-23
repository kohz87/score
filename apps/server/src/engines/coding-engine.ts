import type { CodingRuntime } from '../runtimes/coding/service.ts'
import type { AgentEngine } from './registry.ts'

/** The coding runtime as an engine. It starts Codex, and a program a person switched on
 * (RT.CC-1); it stops and settles the runs of every coding program. */
export function codingEngine(coding: CodingRuntime): AgentEngine {
  return {
    engine: 'codex',
    agents: () => coding.details(),
    startRun: (req) => coding.startRun(req),
    stopRun: (req) => coding.stopRun(req),
    // Its access level is fixed per agent: it never waits for a decision or an answer.
    deliverDecision: () => Promise.resolve('not_pending'),
    answerQuestion: () => Promise.resolve('not_pending'),
    // It has no history to rewind: the room hides the messages in Score, and the program's session for this room is dropped,
    // so its next turn starts fresh instead of remembering what was undone.
    rewindSession: (req) => {
      if (!req.dryRun) coding.forgetRoomSession(req.sessionId, req.agentId)
      return Promise.resolve({ status: 'skipped', reason: 'no_session' })
    },
    sessionContext: () => Promise.resolve(null),
  }
}
