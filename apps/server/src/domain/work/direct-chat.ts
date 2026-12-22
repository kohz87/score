import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { freeRoomName, insertRoom, roomChanged } from '../rooms.ts'

const NameSchema = z.object({ name: z.string() })

/** The agent's Direct chat, made on first use as the list of chats does. Its events go into `drafts`. */
export function directChat(
  sqlite: DatabaseSync,
  agentId: string,
  now: string,
  drafts: DomainEventDraft[],
): string {
  const found = sqlite
    .prepare("SELECT id FROM rooms WHERE kind = 'direct' AND lead_agent_id = ?")
    .get(agentId)
  if (found) return String(found['id'])
  const { name } = NameSchema.parse(
    sqlite
      .prepare(
        `SELECT coalesce((SELECT display_name FROM agent_lifecycle WHERE agent_id = ?1),
                         (SELECT name FROM agent_profiles WHERE id = ?1),
                         (SELECT json_extract(detail, '$.name') FROM agents_proj WHERE id = ?1), ?1) AS name`,
      )
      .get(agentId),
  )
  const id = randomUUID()
  insertRoom(
    sqlite,
    {
      ...{ id, name: freeRoomName(sqlite, name), kind: 'direct' },
      ...{ leadAgentId: agentId, members: [agentId] },
    },
    now,
  )
  drafts.push(...roomChanged(sqlite, id, now))
  return id
}
