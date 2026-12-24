import type { DatabaseSync } from 'node:sqlite'
import type { TelegramSetting } from '@score/contract'
import { z } from 'zod'
import { readAgentNames } from '../domain/agents.ts'
import { mainAgent } from '../domain/main-agent/main.ts'
import { placeOfReply, type Place } from './outbox.ts'
import type { Bot } from './store.ts'

// Where a message from Telegram goes (RT.U5-2, 3): a reply to the chat it answers, one that begins with an agent's name to that
// agent, else to the chat the person picked, else to the main agent.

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
  return (
    [bot.roomId, mainAgent(sqlite)?.roomId ?? null].find((id) => id !== null && open.has(id)) ??
    null
  )
}

/** `@builder …` in front, as on Home: that agent's own chat. A name further on is somebody they speak of. */
function calledChat(sqlite: DatabaseSync, text: string): string | null {
  const name = /^\s*@([\w-]+)(?=[\s,:]|$)/.exec(text)?.[1]
  if (name === undefined) return null
  const row = sqlite
    .prepare("SELECT id FROM rooms WHERE kind = 'direct' AND lead_agent_id = ?")
    .get(name)
  const id = row === undefined ? null : String(row['id'])
  return chatsOf(sqlite).some(({ roomId }) => roomId === id) ? id : null
}

/** In a room a name in front means its member there; from a one-to-one it leads to the other agent's. */
export function placeFor(
  sqlite: DatabaseSync,
  bot: Bot,
  { replyTo, text }: { replyTo: number | null; text: string },
): Place | null {
  const answered = replyTo === null ? null : placeOfReply(sqlite, replyTo)
  if (answered) return answered
  const usual = goesTo(sqlite, bot)
  const inRoom = chatsOf(sqlite).some(({ roomId, agent }) => roomId === usual && !agent)
  const roomId = (inRoom ? null : calledChat(sqlite, text)) ?? usual
  return roomId === null ? null : { roomId, jobId: null }
}
