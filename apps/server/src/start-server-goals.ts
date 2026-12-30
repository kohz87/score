import type { ScoreDb } from './db/index.ts'
import type { GoalServices } from './domain/goals/seam.ts'
import { createGoalDrafter } from './domain/goals/work/drafter.ts'
import { reportsLimit } from './domain/goals/work/limit.ts'
import type { GoalPlace } from './domain/goals/work/place.ts'
import { createGoalRunner, type RunningGoals } from './domain/goals/work/runner.ts'
import type { EnginePort } from './engines/registry.ts'
import type { Ingest } from './hub/ingest.ts'
import { goalCommands, goalFolder, prepareCommands } from './runtimes/coding/long-work/goal-list.ts'
import type { CodingRuntime } from './runtimes/coding/service.ts'
import { codingScreen } from './runtimes/coding/store.ts'

export interface ServerGoalsDeps {
  db: ScoreDb
  ingest: Ingest
  port: EnginePort
  coding: Pick<CodingRuntime, 'workOf' | 'screens'>
  place: GoalPlace
  /** What the routes ask; what is there already stays. */
  services: GoalServices
  clock(this: void): number
  /** Starts the turns that wait. */
  kick(this: void): void
  onError(this: void, error: unknown): void
}

/** What works on goals in the running server (decision 241). */
export function buildServerGoals(deps: ServerGoalsDeps): RunningGoals {
  const { db, ingest, port, coding, place, services, clock, kick, onError } = deps
  const stop = (run: { agentId: string; runId: string }) =>
    port.engines.engineOfRun(run.runId, run.agentId).stopRun(run)
  const runner = createGoalRunner({
    ...{ db, ingest, place, stop, kick, clock, onError },
    services: () => services,
    workOf: (runId) => coding.workOf(runId),
    hasRoom: (copy) => coding.screens?.hasRoom(copy) ?? Promise.resolve(true),
  })
  services.runner = runner
  services.drafter ??= createGoalDrafter({ db, ingest, stop, kick, onError })
  services.commands ??= goalCommands
  services.screens ??= (sqlite, id) => {
    const screen = codingScreen(sqlite, id)
    return screen === null ? [] : [screen]
  }
  services.prepare ??= prepareCommands
  services.reportsLimit ??= reportsLimit
  services.commandsIn ??= goalFolder
  return runner
}
