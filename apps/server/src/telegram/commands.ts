import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { TextToSend } from './api.ts'
import { makeButton, type Place } from './outbox.ts'
import type { Bot } from './store.ts'
import { chatName } from '../domain/plain-names.ts'
import { isOver, lineOf, waitingRows } from '../domain/what-waits.ts'
import { chatsOf, goesTo, lastUsed } from './where.ts'

// What a message that begins with "/" does (RT.U5-2, 3). None of them reaches an agent, nor Score's own "/" commands.

export const PICK_FIRST = 'Pick a chat first: send /to.'
const HELP =
  'Write here and it goes to your agent in Score. /to picks the chat, /stop stops what runs there (/stop @name: in that agent’s chat), /status says what waits.'
const UNKNOWN = 'Score doesn’t know this command. It knows /to, /stop and /status.'
/** Telegram takes up to 100 buttons; more than these are no list to pick from. */
const CHATS = 40
const WEEK_MS = 7 * 24 * 60 * 60_000
const LINES = 15

/** The word after the slash, or null: not a command. A path like /home/x is none. */
export const commandOf = (text: string): string | null =>
  /^\/([a-z0-9_]{1,32})(?:@\w+)?(?:\s|$)/i.exec(text)?.[1]?.toLowerCase() ?? null

const RunningSchema = z.array(
  z.object({ message_id: z.string(), agent_id: z.string(), room_id: z.string() }),
)
/** The replies that are being written or wait there. */
export const runningIn = (sqlite: DatabaseSync, place: Place | null) =>
  RunningSchema.parse(
    sqlite
      .prepare(
        `SELECT message_id, agent_id, room_id FROM message_runs WHERE state IN ('pending', 'active') AND purpose IS NULL
           AND orchestration_attempt_id IS NULL AND (?1 IS NULL OR room_id = ?1) AND (?2 IS NULL OR job_id = ?2)
         ORDER BY created_at LIMIT 100`,
      )
      .all(place?.roomId ?? null, place?.jobId ?? null),
  )

/** The answer to a command; /stop is for whoever can stop. */
export function answerCommand(
  sqlite: DatabaseSync,
  bot: Bot,
  command: string,
  now: number,
): TextToSend {
  switch (command) {
    case 'start':
    case 'help':
      return { text: HELP }
    case 'to':
      return pickList(sqlite, bot, now)
    case 'status':
      return { text: statusOf(sqlite, bot) }
  }
  return { text: UNKNOWN }
}

function pickList(sqlite: DatabaseSync, bot: Bot, now: number): TextToSend {
  const chats = chatsOf(sqlite)
  // By name the new ones would be left out: with many chats those the person used last are there.
  const near = chats.length > CHATS ? lastUsed(sqlite, chats, CHATS) : chats
  const current = goesTo(sqlite, bot)
  const at = new Date(now).toISOString()
  const endsAt = new Date(now + WEEK_MS).toISOString()
  const buttons = near.map(({ roomId, name, agent }) => {
    const button = { userId: bot.person!.id, kind: 'chat', about: roomId, choice: 'pick' } as const
    const data = makeButton(sqlite, { ...button, endsAt }, at)
    return [{ text: `${agent ? '' : 'Room: '}${name}`.slice(0, 60), data }]
  })
  if (buttons.length === 0) return { text: 'There is no chat in Score yet.' }
  const now_ = current === null ? '' : ` Now: ${chatName(sqlite, current)}.`
  const more =
    chats.length > CHATS
      ? ` These were used last. ${chats.length - CHATS} more can be picked in Score.`
      : ''
  return { text: `Where should your messages go?${now_}${more}`, buttons }
}

function statusOf(sqlite: DatabaseSync, bot: Bot): string {
  const to = goesTo(sqlite, bot)
  const runs = runningIn(sqlite, null)
  const rooms = [...new Set(runs.map(({ room_id: roomId }) => roomId))]
  const waits = waitingRows(sqlite, '').filter(({ what }) => !isOver(what))
  const list = (lines: string[]) => [
    ...lines.slice(0, LINES),
    ...(lines.length > LINES ? [`And ${lines.length - LINES} more.`] : []),
  ]
  return [
    to === null ? PICK_FIRST : `Your messages go to ${chatName(sqlite, to)}.`,
    ...(rooms.length === 0
      ? ['Nobody works in a chat now.']
      : list(rooms.map((roomId) => `Work goes on in ${chatName(sqlite, roomId)}.`))),
    ...(waits.length === 0
      ? ['Nothing waits for you.']
      : list(waits.map((row) => lineOf(sqlite, row)))),
  ].join('\n')
}
