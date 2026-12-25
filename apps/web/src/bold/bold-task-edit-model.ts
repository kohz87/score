import type { AgentSummary } from '@score/contract'
import { ApiError } from '../data/api.ts'
import { onTeam } from './bold-agents.ts'
import { pairingProblem } from './bold-errors.ts'

export function failureText(failure: unknown, verb: string): string {
  const pairing = pairingProblem(failure)
  if (pairing) return pairing
  if (failure instanceof ApiError && [400, 409].includes(failure.status)) return failure.message
  return `Couldn’t ${verb}. Try again.`
}

/** Who is offered for a task; one that can't take it now is listed with the reason (`taskRefusal`). */
export const workers = (agents: AgentSummary[]) => agents.filter(onTeam)
