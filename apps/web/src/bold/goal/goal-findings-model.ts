import type { GoalFinding } from '@score/contract'

export const SEVERITY: Record<GoalFinding['severity'], string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
}
/** Repaired is only what an agent has looked at again; that files were changed says nothing yet. */
export function findingState({ state }: Pick<GoalFinding, 'state'>, over: boolean): string {
  if (state === 'fixed') return 'Repaired'
  if (state === 'changed') return 'Changed, not seen again yet'
  return over ? 'Still open' : 'To be repaired'
}
/** "3 found, 2 repaired" */
export const foundWords = (findings: readonly Pick<GoalFinding, 'state'>[]): string =>
  `${findings.length} found, ${findings.filter(({ state }) => state === 'fixed').length} repaired`
