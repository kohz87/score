import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { readAgent } from './agents.ts'

// How agents and chats are called where there is only text: in Telegram, and in the brief of the morning.

export const nameOf = (sqlite: DatabaseSync, agentId: string | null) =>
  (agentId && (readAgent(sqlite, agentId)?.name ?? agentId)) || 'An agent'
export function chatName(sqlite: DatabaseSync, roomId: string): string {
  const row = z
    .object({ name: z.string(), kind: z.string(), lead: z.string().nullable() })
    .optional()
    .parse(
      sqlite
        .prepare('SELECT name, kind, lead_agent_id AS lead FROM rooms WHERE id = ?')
        .get(roomId),
    )
  if (!row) return 'a chat that is gone'
  return row.kind === 'direct' && row.lead ? nameOf(sqlite, row.lead) : row.name
}
