import { isPastProgram, type AgentSummary } from '@score/contract'

export type PersonaWords = {
  title: string
  persona: string | null
  instructions: string | null
  single: string | null
}

const PAIR: PersonaWords = {
  title: 'Profile',
  persona: 'Persona',
  instructions: 'Instructions',
  single: null,
}
const ONE: PersonaWords = {
  title: 'Personality and instructions',
  persona: null,
  instructions: null,
  single: 'Personality and instructions',
}

/**
 * The words for the texts that say who an agent is (RT-runtime.md 2.5): two texts, or one where the program takes one.
 * No `default`: a new runtime fails typecheck here instead of getting the wrong form (decision 193).
 */
export function personaWords(agent: Pick<AgentSummary, 'runtime'>): PersonaWords {
  const runtime = agent.runtime
  switch (runtime) {
    case undefined:
    case 'hermes':
    case 'score':
      return PAIR
    case 'codex':
    case 'claude-code':
    case 'opencode':
      return ONE
  }
  if (isPastProgram(runtime)) return ONE
  const never: never = runtime
  return never
}
