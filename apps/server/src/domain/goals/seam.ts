import type { GoalScreen } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'

// Where a goal is handed over (decision 240). The card, its data and who may touch them are here; the loop that works on a
// goal is not. A server without a runner keeps the card and says that it can't start it.

/**
 * What works on goals. Score has written the new state before it calls; a runner takes what it has to do from the goal,
 * so that it finds it again after a restart, and writes through `door.ts` alone. None of these throws or waits.
 */
export interface GoalRunner {
  /** The goal waits: after Start, and after "Go on". */
  wake(goalId: string): void
  /** The goal was paused or ended by the person, or its chat's agent left the team: whatever works on it has to stop. */
  halt(goalId: string): void
}

/** Turns the person's words into a draft of the card. Its answer is text of an agent: `draft.ts` alone reads it. */
export interface GoalDrafter {
  draft(asked: { goalId: string; agentId: string; text: string }): Promise<string>
}

/** What this server has for goals. Everything may be missing. */
export interface GoalServices {
  runner?: GoalRunner | undefined
  drafter?: GoalDrafter | undefined
  /**
   * The commands that Score itself may run for a line: the list of the project that this agent works on in this chat; with `copy`, of
   * the project that this copy was made of.
   */
  commands?(sqlite: DatabaseSync, agentId: string, jobId: string, copy?: string): string[]
  /** Those that prepare a copy of it, in their order (decision 253). */
  prepare?(sqlite: DatabaseSync, agentId: string, jobId: string, copy?: string): string[]
  /** That project's folder; null: there is no list. */
  commandsIn?(sqlite: DatabaseSync, agentId: string, jobId: string, copy?: string): string | null
  screens?(sqlite: DatabaseSync, agentId: string): GoalScreen[]
  /** Whether its program tells when the limit of the plan is used up. */
  reportsLimit?(sqlite: DatabaseSync, agentId: string): boolean
}

export const NO_RUNNER = 'This Score can’t start long work yet. The goal is kept here.'
