import type { Engine } from '@score/contract'
import { HttpError } from '../errors.ts'
import { engineLabel } from './labels.ts'
import type { AgentEngine } from './registry.ts'

/**
 * Stands in for an engine this server doesn't have (a run stored for `score` before R2, a coding run where no coding runtime
 * was built). Nothing of it can be running here, so a decision is a definite failure rather than one to send again.
 */
export function absentEngine(runtime: string, engine: Engine): AgentEngine {
  const refuse = (): Promise<never> => {
    const message = `${engineLabel(runtime)} isn’t available in this version of Score.`
    return Promise.reject(new HttpError(422, 'unsupported', message, { notice: message }))
  }
  return {
    engine,
    agents: () => Promise.resolve([]),
    startRun: refuse,
    stopRun: refuse,
    deliverDecision: () => Promise.resolve('failed'),
    answerQuestion: () => Promise.resolve('not_pending'),
    rewindSession: () => Promise.resolve({ status: 'skipped', reason: 'no_session' }),
    sessionContext: () => Promise.resolve(null),
  }
}
