import { programEfforts, programOf } from '../engines/program.ts'
import type { DatabaseSync } from 'node:sqlite'
import { CHAT_EFFORT_LEVELS } from '@score/contract'
import { z } from 'zod'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { effortsOf } from '../runtimes/score/providers/efforts.ts'
import { providerRef } from './model-provider-ref.ts'
import { getScoreAgent } from './score-agents/store.ts'

// An agent's effort in one chat (decision 178). It wins over the agent's own setting in that chat and nowhere else.

const ChosenSchema = z.object({ model: z.string(), provider: z.string().nullable() })
const RowSchema = z.object({ room_id: z.string(), agent_id: z.string(), effort: z.string() })

/**
 * What the agent's model takes: `asked`, else in this chat, where `roomId` is given and the chat has a model of its own for
 * it. Empty when the model has no effort. A Hermes agent: what Hermes takes and Score offers.
 */
export function effortLevelsOf(
  sqlite: DatabaseSync,
  agentId: string,
  roomId?: string,
  asked?: z.infer<typeof ChosenSchema>,
): readonly string[] {
  const chosen =
    asked || roomId === undefined
      ? asked
      : ChosenSchema.optional().parse(
          sqlite
            .prepare('SELECT model, provider FROM chat_models WHERE room_id = ? AND agent_id = ?')
            .get(roomId, agentId),
        )
  const program = programOf(sqlite, agentId)
  if (program) return programEfforts(program.runtime, chosen?.model ?? program.model)
  const own = getScoreAgent(sqlite, agentId)?.model
  if (!own) return CHAT_EFFORT_LEVELS
  const provider = providerRef(sqlite, chosen?.provider ?? own.providerId)
  if (!provider) return CHAT_EFFORT_LEVELS
  const taken = effortsOf(provider.kind, chosen?.model ?? own.model)
  return CHAT_EFFORT_LEVELS.filter((level) => taken.includes(level))
}

export function isMember(sqlite: DatabaseSync, roomId: string, agentId: string): boolean {
  const room = sqlite.prepare('SELECT members FROM rooms WHERE id = ?').get(roomId) as
    { members: string } | undefined
  return room !== undefined && z.array(z.string()).parse(JSON.parse(room.members)).includes(agentId)
}

const changed = (
  roomId: string,
  agentId: string,
  effort: string | null,
  reason: 'person' | 'model' | 'member',
): DomainEventDraft => ({ type: 'effort.changed', data: { roomId, agentId, effort, reason } })

export function setChatEffort(
  sqlite: DatabaseSync,
  roomId: string,
  agentId: string,
  effort: string | null,
  now: string,
): DomainEventDraft[] {
  if (effort === null)
    sqlite
      .prepare('DELETE FROM chat_efforts WHERE room_id = ? AND agent_id = ?')
      .run(roomId, agentId)
  else
    sqlite
      .prepare(
        `INSERT INTO chat_efforts (room_id, agent_id, effort, set_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (room_id, agent_id) DO UPDATE SET effort = excluded.effort, set_at = excluded.set_at`,
      )
      .run(roomId, agentId, effort, now)
  return [changed(roomId, agentId, effort, 'person')]
}

/** The agents set to another effort in this chat, or in every chat when none is named. */
export function chatEffortsOfRoom(
  sqlite: DatabaseSync,
  roomId: string | null,
): { roomId: string; agentId: string; effort: string }[] {
  return z
    .array(RowSchema)
    .parse(
      sqlite
        .prepare(
          `SELECT room_id, agent_id, effort FROM chat_efforts
           ${roomId === null ? '' : 'WHERE room_id = ?'} ORDER BY room_id, agent_id`,
        )
        .all(...(roomId === null ? [] : [roomId])),
    )
    .map((row) => ({ roomId: row.room_id, agentId: row.agent_id, effort: row.effort }))
}

export function chatEffortsOfAgent(
  sqlite: DatabaseSync,
  agentId: string,
): {
  roomId: string
  roomName: string
  roomKind: 'group' | 'direct'
  jobTitle: string | null
  effort: string
}[] {
  return (
    sqlite
      .prepare(
        `SELECT e.room_id, r.name, r.role, e.effort,
           (SELECT title FROM jobs j WHERE j.room_id = e.room_id AND j.is_default = 0 AND j.state != 'closed'
              AND j.deleted_at IS NULL ORDER BY j.updated_at DESC LIMIT 1) AS job_title
         FROM chat_efforts e JOIN rooms r ON r.id = e.room_id
         WHERE e.agent_id = ? ORDER BY r.name`,
      )
      .all(agentId) as {
      room_id: string
      name: string
      role: string
      effort: string
      job_title: string | null
    }[]
  ).map((row) => ({
    roomId: row.room_id,
    roomName: row.name,
    roomKind: row.role === 'direct' ? ('direct' as const) : ('group' as const),
    jobTitle: row.job_title,
    effort: row.effort,
  }))
}

/**
 * The effort a turn runs at in this chat, recorded on the turn for its reply's label. A level the agent no longer takes
 * (it moved to another program) goes back to its own, and the room is told why.
 */
export function effortForTurn(
  sqlite: DatabaseSync,
  turn: { roomId: string; agentId: string; turnId: string },
): { effort: string | null; drafts: DomainEventDraft[] } {
  const row = sqlite
    .prepare('SELECT effort FROM chat_efforts WHERE room_id = ? AND agent_id = ?')
    .get(turn.roomId, turn.agentId) as { effort: string } | undefined
  if (!row) return { effort: null, drafts: [] }
  // An agent taken out of the chat and asked by name again starts from its own.
  if (!isMember(sqlite, turn.roomId, turn.agentId)) {
    sqlite
      .prepare('DELETE FROM chat_efforts WHERE room_id = ? AND agent_id = ?')
      .run(turn.roomId, turn.agentId)
    return { effort: null, drafts: [changed(turn.roomId, turn.agentId, null, 'member')] }
  }
  if (!effortLevelsOf(sqlite, turn.agentId, turn.roomId).includes(row.effort)) {
    sqlite
      .prepare('DELETE FROM chat_efforts WHERE room_id = ? AND agent_id = ?')
      .run(turn.roomId, turn.agentId)
    return { effort: null, drafts: [changed(turn.roomId, turn.agentId, null, 'model')] }
  }
  // This one message may ask for another model (`/model`): what that one doesn't take is not sent, and not said of the reply.
  const asked = ChosenSchema.optional().parse(
    sqlite
      .prepare('SELECT model, provider FROM message_runs WHERE turn_id = ? AND model IS NOT NULL')
      .get(turn.turnId),
  )
  if (asked && !effortLevelsOf(sqlite, turn.agentId, turn.roomId, asked).includes(row.effort))
    return { effort: null, drafts: [] }
  sqlite
    .prepare('UPDATE message_runs SET effort = ? WHERE turn_id = ?')
    .run(row.effort, turn.turnId)
  sqlite
    .prepare(
      'UPDATE messages SET effort = ? WHERE id = (SELECT message_id FROM message_runs WHERE turn_id = ?)',
    )
    .run(row.effort, turn.turnId)
  return { effort: row.effort, drafts: [] }
}
