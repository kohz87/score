import type { DatabaseSync } from 'node:sqlite'
import type { TelegramSetting } from '@score/contract'
import { z } from 'zod'
import { readAgentNames } from '../domain/agents.ts'
import { placeOfReply, type Place } from './outbox.ts'
import type { Bot } from './store.ts'

// Where a message from Telegram goes (RT.U5-2, 3): a reply to the chat it answers, else to the chat the person picked, else to
// the main agent.

/** The one place for the main agent's own chat (RT.U5-1). There is none yet. */
const mainAgentRoom = (): string | null => null

const RowSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['room', 'direct']),
  lead: z.string().nullable(),
})
/** Every chat that takes a message now: the one-to-ones of the agents on the team, then the rooms. */
export function chatsOf(sqlite: DatabaseSync): TelegramSetting['chats'] {
  const names = new Map(readAgentNames(sqlite).map(({ id, name }) => [id, name]))
  return z
    .array(RowSchema)
    .parse(
      sqlite
        .prepare(
          `SELECT id, name, kind, lead_agent_id AS lead FROM rooms WHERE archived = 0 OR kind = 'direct'
           ORDER BY kind = 'room', name COLLATE NOCASE, id`,
        )
        .all(),
    )
    .flatMap(({ id: roomId, name, kind, lead }): TelegramSetting['chats'] => {
      if (kind === 'room') return [{ roomId, name, agent: false }]
      const agent = lead === null ? undefined : names.get(lead)
      return agent === undefined ? [] : [{ roomId, name: agent, agent: true }]
    })
}

/** Null: the person has to pick one first. A chat that is gone counts as none. */
export function goesTo(sqlite: DatabaseSync, bot: Pick<Bot, 'roomId'>): string | null {
  const open = new Set(chatsOf(sqlite).map(({ roomId }) => roomId))
  return [bot.roomId, mainAgentRoom()].find((id) => id !== null && open.has(id)) ?? null
}

export function placeFor(sqlite: DatabaseSync, bot: Bot, replyTo: number | null): Place | null {
  const answered = replyTo === null ? null : placeOfReply(sqlite, replyTo)
  if (answered) return answered
  const roomId = goesTo(sqlite, bot)
  return roomId === null ? null : { roomId, jobId: null }
}
