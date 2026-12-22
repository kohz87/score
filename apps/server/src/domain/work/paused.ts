import type { DatabaseSync } from 'node:sqlite'
import { agentPausedAt } from '../agent-lifecycle.ts'
import { teamPausedAt } from '../team-pause.ts'

/** Whether nothing may start for the agent by itself: it or the whole team is paused. */
export const workPaused = (sqlite: DatabaseSync, agentId: string): boolean =>
  teamPausedAt(sqlite) !== null || agentPausedAt(sqlite, agentId) !== null
