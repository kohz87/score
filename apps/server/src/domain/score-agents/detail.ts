import type { AgentDetail } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { defaultAgentStyle, readAgentStyle } from '../agents.ts'
import { skillNamesOf } from '../skills/store.ts'
import { ownPermissions } from '../team-rules.ts'
import { memoryPage } from './memory.ts'
import { listScoreAgents, profileTexts } from './store.ts'

const EXCERPT_CHARACTERS = 280

/** The first lines of Persona, for the agent card. */
function firstLines(text: string): string {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' ')
  const characters = Array.from(lines)
  return characters.length <= EXCERPT_CHARACTERS
    ? lines
    : `${characters.slice(0, EXCERPT_CHARACTERS - 1).join('')}…`
}

const BusySchema = z.object({ profile: z.string(), waiting: z.literal([0, 1]) })

/** Score's own agents as the team sees them. `providerLabel` answers null for a provider that is gone. */
export function scoreAgentDetails(
  sqlite: DatabaseSync,
  providerLabel: (providerId: string) => string | null,
): AgentDetail[] {
  // The words of domain/agent-status.ts, which follows each run between two reads of this list.
  const busy = new Map(
    sqlite
      .prepare(
        `SELECT profile, MAX(status = 'waiting_for_approval') AS waiting FROM runs
         WHERE status IN ('queued','running','waiting_for_approval') GROUP BY profile`,
      )
      .all()
      .map((row) => BusySchema.parse(row))
      .map((row) => [row.profile, row.waiting === 1 ? 'waiting' : 'working'] as const),
  )
  return listScoreAgents(sqlite).map((agent, index): AgentDetail => {
    const status = busy.get(agent.id)
    return {
      id: agent.id,
      name: agent.name,
      role: agent.role,
      style: readAgentStyle(sqlite, agent.id) ?? defaultAgentStyle(index),
      status: status ?? 'idle',
      activity: status ? 'Running a turn' : null,
      model: {
        id: agent.model.model,
        label: agent.model.model,
        via: providerLabel(agent.model.providerId) ?? 'Provider removed',
        fallback: agent.fallbacks[0]?.model ?? null,
      },
      served: true,
      engine: 'score',
      runtime: 'score',
      tagline: agent.role,
      personality: {
        excerpt: firstLines(profileTexts(sqlite, agent.id).persona.text),
        source: 'profile',
      },
      reportsTo: null,
      worksIn: null,
      rulesFile: null,
      skills: skillNamesOf(sqlite, agent.id).map((name) => ({ name, enabled: true })),
      memory: memoryPage(sqlite, agent.id, {}).items,
      tools: [],
      helpersMax: null,
      routines: [],
      channels: [],
      permissions: ownPermissions(sqlite, agent.id),
    }
  })
}
