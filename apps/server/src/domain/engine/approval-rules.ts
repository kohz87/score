// The team's approval rules that need no knowledge of an engine: Never rules, labels and the rule shapes (RT.R1a).
import type { ApprovalMode, Rule } from '@score/contract'

export const NEVER_PREFIX = 'never:'
export const neverId = (glob: string): string => `${NEVER_PREFIX}${glob}`

export function patternLabel(key: string): string {
  return key.charAt(0).toUpperCase() + key.slice(1)
}

export function neverRule(glob: string): Rule {
  return { id: neverId(glob), label: glob, pattern: glob, readOnly: false }
}

/** The expected Hermes config of a profile: team baseline, minus the agent's own go-ahead removals, plus its extra Nevers. */
export interface Baseline {
  mode: ApprovalMode
  goAhead: string[]
  never: string[]
}
export interface AgentOverrides {
  /** Go-ahead keys this agent has taken back (stricter than the team). */
  withoutGoAhead: string[]
  /** Never globs only this agent has. */
  extraNever: string[]
}
