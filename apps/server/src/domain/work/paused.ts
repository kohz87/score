import type { DatabaseSync } from 'node:sqlite'
import { agentPausedAt } from '../agent-lifecycle.ts'
import { teamPausedAt } from '../team-pause.ts'

/** Who is paused, as a sentence, when nothing may start for the agent; null: it may. */
export const pausedNote = (
  sqlite: DatabaseSync,
  agent: { id: string; name: string },
): string | null =>
  teamPausedAt(sqlite) !== null
    ? 'The team is paused.'
    : agentPausedAt(sqlite, agent.id) !== null
      ? `${agent.name} is paused.`
      : null

/** Whether nothing may start for the agent by itself: it or the whole team is paused. */
export const workPaused = (sqlite: DatabaseSync, agentId: string): boolean =>
  teamPausedAt(sqlite) !== null || agentPausedAt(sqlite, agentId) !== null
