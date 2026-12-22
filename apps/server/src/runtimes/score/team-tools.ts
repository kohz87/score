import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../db/index.ts'
import type { Orchestrator } from '../../domain/orchestration/executor.ts'
import type { OwnRight } from './gate-facts.ts'
import type { OwnTool } from './tool-specs.ts'
import { createHandOffTools, HAND_OFF_NAMES, handOffRight, handOffSpecs } from './tools/hand-off.ts'
import { createLeadTools, LEAD_NAMES } from './tools/lead.ts'
import { ownRight, ownToolSpecs } from './tools/own-tools.ts'
import type { EngineTools } from './turn-tools.ts'
import type { Clock } from './types.ts'

// What a Score agent has as a member of a team, beside the tools of RT.R3-10: handing work on, and leading. RT.R3-15 puts
// the answer into `EngineTools`, `ToolFacts.own` and the gate's `ownRight`.

export interface TeamTools extends Required<
  Pick<EngineTools, 'ownRunners' | 'leadBegan' | 'runEnded'>
> {
  /** For the gate: every one of Score's own tools. */
  ownRight: OwnRight
  /** For `ToolFacts.own`: every one this turn has. */
  ownSpecs(sqlite: DatabaseSync, run: { agentId: string; runId: string }): OwnTool[]
}

export function createTeamTools(deps: {
  db: ScoreDb
  clock: Clock
  /** Asked at each call: the orchestrator is made after the engine. */
  orchestrator(this: void): Pick<Orchestrator, 'handleTool'>
  toolText(this: void, bytes: Buffer): string
  onError(this: void, error: unknown): void
}): TeamTools {
  const { db, clock, toolText } = deps
  const lead = createLeadTools(deps)
  const handOff = createHandOffTools({ db, now: () => clock.now(), toolText })
  return {
    ownRunners: new Map([
      ...HAND_OFF_NAMES.map((name) => [name, handOff] as const),
      ...LEAD_NAMES.map((name) => [name, lead.runner] as const),
    ]),
    leadBegan: (turn) => lead.began(turn),
    runEnded: (runId) => lead.ended(runId),
    ownRight: (sqlite, agentId, name) =>
      handOffRight(sqlite, agentId, name) ??
      lead.right(agentId, name) ??
      ownRight(sqlite, agentId, name),
    ownSpecs: (sqlite, run) => [
      ...ownToolSpecs(sqlite, run),
      ...handOffSpecs(sqlite, run),
      ...lead.specs(run.runId),
    ],
  }
}
