import type { DatabaseSync } from 'node:sqlite'
import type { TelegramSetting } from '@score/contract'
import { z } from 'zod'
import { readAgentNames } from '../domain/agents.ts'
import { defaultJobId } from '../domain/job-sessions.ts'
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

/** As many of these chats, still in their order: those with the newest message, a new chat by when it was made. */
export function lastUsed<Chat extends { roomId: string }>(
  sqlite: DatabaseSync,
  chats: readonly Chat[],
  most: number,
): Chat[] {
  const newest = sqlite
    .prepare(
      `SELECT id FROM rooms ORDER BY COALESCE(
         (SELECT MAX(created_at) FROM messages WHERE room_id = rooms.id), created_at) DESC, id`,
    )
    .all()
    .map(({ id }) => String(id))
  const there = new Set(chats.map(({ roomId }) => roomId))
  const kept = new Set(newest.filter((id) => there.has(id)).slice(0, most))
  return chats.filter(({ roomId }) => kept.has(roomId))
}

/** The main agent's chat is the one Home shows, also after a new one was begun there. */
function placeIn(sqlite: DatabaseSync, roomId: string): { roomId: string; jobId: string | null } {
  const main = mainAgent(sqlite)
  const isFirst = main?.roomId !== roomId || main.jobId === defaultJobId(sqlite, roomId)
  return { roomId, jobId: isFirst ? null : main.jobId }
}

/** Null: the person has to pick one first. A chat that is gone counts as none. */
export function goesTo(sqlite: DatabaseSync, bot: Pick<Bot, 'roomId'>): string | null {
  const open = new Set(chatsOf(sqlite).map(({ roomId }) => roomId))
  return (
    [bot.roomId, mainAgent(sqlite)?.roomId ?? null].find((id) => id !== null && open.has(id)) ??
    null
  )
}

/** The name in front, whoever that is. */
export const calledName = (text: string): string | null =>
  /^\s*@([^\s,:]+)(?=[\s,:]|$)/.exec(text)?.[1] ?? null
/** `@builder …` in front, as on Home: by its id or its name, in letters of any size. A name further on is somebody they speak of. */
export function calledAgent(sqlite: DatabaseSync, text: string): string | null {
  const name = calledName(text)?.toLowerCase()
  if (name === undefined) return null
  const all = readAgentNames(sqlite)
  const isIt = (word: string) => word.toLowerCase() === name
  return (all.find(({ id }) => isIt(id)) ?? all.find((agent) => isIt(agent.name)))?.id ?? null
}
function calledChat(sqlite: DatabaseSync, text: string): string | null {
  const name = calledAgent(sqlite, text)
  if (name === null) return null
  const row = sqlite
    .prepare("SELECT id FROM rooms WHERE kind = 'direct' AND lead_agent_id = ?")
    .get(name)
  const id = row === undefined ? null : String(row['id'])
  return chatsOf(sqlite).some(({ roomId }) => roomId === id) ? id : null
}

/**
 * What `/stop` and `/stop @builder` mean: like a message with these words. In a room the name is a member's, and only what that
 * one does there ends. Null: no chat; `unknown`: nobody has that name.
 */
export function stopIn(
  sqlite: DatabaseSync,
  bot: Bot,
  { replyTo, text }: { replyTo: number | null; text: string },
): { place: Place; agentId: string | null } | { unknown: string } | null {
  const words = text.replace(/^\s*\/\S*/, '')
  const name = calledName(words)
  const agentId = calledAgent(sqlite, words)
  if (name !== null && agentId === null) return { unknown: name }
  const place = placeFor(sqlite, bot, { replyTo, text: '' })
  if (agentId === null) return place && { place, agentId }
  const inRoom = chatsOf(sqlite).some(({ roomId, agent }) => roomId === place?.roomId && !agent)
  if (place && inRoom) return { place, agentId }
  const roomId = calledChat(sqlite, words)
  return roomId === null ? { unknown: name! } : { place: placeIn(sqlite, roomId), agentId: null }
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
  return roomId === null ? null : placeIn(sqlite, roomId)
}
