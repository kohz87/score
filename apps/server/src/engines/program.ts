import { CODING_EFFORTS, type CodingRuntime } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { getCodingAgent, type StoredCodingAgent } from '../runtimes/coding/store.ts'
import { effortsOf } from '../runtimes/score/providers/efforts.ts'

/** What a coding agent runs on, as it is set now; null for an agent of any other engine. */
export const programOf = (
  sqlite: DatabaseSync,
  agentId: string,
): Pick<StoredCodingAgent, 'runtime' | 'model' | 'effort'> | null => getCodingAgent(sqlite, agentId)

/** Whose models a program runs, where its model has a full name; an alias (`opus`) is in no list. */
const VENDORS: Partial<Record<CodingRuntime, 'anthropic' | 'openai'>> = {
  'claude-code': 'anthropic',
  codex: 'openai',
}

/** The levels of effort a program takes with this model; all of its own where nobody says what the model takes. */
export function programEfforts(runtime: CodingRuntime, model: string | null): readonly string[] {
  const levels = CODING_EFFORTS[runtime] ?? []
  const vendor = VENDORS[runtime]
  if (!model || !vendor) return levels
  const taken = effortsOf(vendor, model)
  return levels.filter((level) => taken.includes(level))
}
