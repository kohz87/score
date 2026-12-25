import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../errors.ts'
import type { TextToSend } from './api.ts'
import { bundlesOf, type Bundle } from './bundle.ts'
import { FROM_TELEGRAM } from './chains.ts'
import { commandOf, PICK_FIRST, runningIn } from './commands.ts'
import type { Downloads } from './downloads.ts'
import { chatName, nameOf } from '../domain/plain-names.ts'
import type { Place } from './outbox.ts'
import { dropInbox, messagesBefore, type Bot, type InboxMessage } from './store.ts'
import { calledAgent, chatsOf, placeFor, stopIn } from './where.ts'
import type { WorkDeps } from './work.ts'

// /stop (RT.U5-2, 3): ends what runs in a chat, and takes away what the person wrote for it before and Score hasn't begun.

/** Chats where something runs that was asked from Telegram. The index is named for the same reason as in `answers.ts`. */
export const ELSEWHERE = `
  SELECT DISTINCT t.room_id, r.lead_agent_id AS lead FROM message_runs t INDEXED BY message_runs_queue
    CROSS JOIN rooms r ON r.id = t.room_id
  WHERE t.state IN ('pending', 'active') AND t.purpose IS NULL AND t.orchestration_attempt_id IS NULL AND ${FROM_TELEGRAM('t')}
  ORDER BY t.room_id`
const NAMED = 3

/** Where work goes on, and how it is stopped from here. Empty: nowhere. */
function goesOn(sqlite: DatabaseSync): string {
  const rows = z
    .array(z.object({ room_id: z.string(), lead: z.string().nullable() }))
    .parse(sqlite.prepare(ELSEWHERE).all())
  if (rows.length === 0) return ''
  const own = new Set(chatsOf(sqlite).flatMap((chat) => (chat.agent ? [chat.roomId] : [])))
  const names = rows.slice(0, NAMED).map(({ room_id: roomId, lead }) => {
    const how =
      own.has(roomId) && lead ? `/stop @${lead}` : 'answer a message from there with /stop'
    return `${chatName(sqlite, roomId)} (${how})`
  })
  const more = rows.length > NAMED ? ` and ${rows.length - NAMED} more` : ''
  return ` Something you asked for runs in ${names.join(', ')}${more}.`
}

/** Stops it, and answers with what to say in the transaction that takes the command. */
export async function stopThere(
  { db, stop, onError }: Pick<WorkDeps, 'db' | 'stop' | 'onError'>,
  bot: Bot,
  control: InboxMessage,
  downloads: Downloads,
): Promise<TextToSend | ((sqlite: DatabaseSync) => TextToSend)> {
  const meant = db.read((sqlite) => stopIn(sqlite, bot, control.what))
  if (!meant) return { text: PICK_FIRST }
  if ('unknown' in meant)
    return { text: `No agent here is called ${meant.unknown.slice(0, 60)}. Nothing was stopped.` }
  const { place, agentId } = meant
  const running = db
    .read((sqlite) => runningIn(sqlite, place))
    .filter((run) => agentId === null || run.agent_id === agentId)
  const ends = await Promise.allSettled(
    running.map(({ room_id: roomId, message_id: messageId }) => stop(roomId, messageId)),
  )
  const failed = ends.flatMap((end) => (end.status === 'rejected' ? [end.reason as unknown] : []))
  for (const error of failed) if (!(error instanceof HttpError)) onError(error)
  return (sqlite) => {
    const chat = chatName(sqlite, place.roomId)
    const what = agentId === null ? chat : `${chat} for ${nameOf(sqlite, agentId)}`
    const isThere = ({ rows: [first], text }: Bundle) => {
      const to: Place | null =
        first!.place ?? downloads.placeOf(first!.n) ?? placeFor(sqlite, bot, first!.what)
      const same = to?.roomId === place.roomId && (place.jobId === null || to.jobId === place.jobId)
      const isTheirs = agentId === null || calledAgent(sqlite, text) === agentId
      return same && isTheirs && commandOf(text) === null
    }
    const waiting = bundlesOf(messagesBefore(sqlite, control.n)).filter(isThere)
    dropInbox(
      sqlite,
      waiting.flatMap(({ rows }) => rows.map(({ n }) => n)),
    )
    const begun =
      failed.length > 0
        ? `Not everything in ${what} could be stopped. Look in Score.`
        : running.length > 0
          ? `Stopped what ran in ${what}.`
          : `Nothing runs in ${what}.`
    const notBegun =
      waiting.length === 0
        ? ''
        : waiting.length === 1
          ? ' 1 message that still waited for it wasn’t started.'
          : ` ${waiting.length} messages that still waited for it weren’t started.`
    return { text: begun + notBegun + (running.length === 0 ? goesOn(sqlite) : '') }
  }
}
