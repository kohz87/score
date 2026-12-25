import type { MessagePart, TelegramSetting } from '@score/contract'
import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { readAgentNames } from '../domain/agents.ts'
import { mainAgent } from '../domain/main-agent/main.ts'
import { chatName, nameOf } from '../domain/plain-names.ts'
import type { Tell, TellPhone, TellState } from '../domain/telling/phone.ts'
import { workPaused } from '../domain/work/paused.ts'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { promptLine } from '../visible-text.ts'
import { putOutbox } from './outbox.ts'
import { asWritten, pieces } from './split.ts'
import { botOf } from './store.ts'

// What agents write to the person because they asked for it (decision 231): who may, how often, and what became of it. It goes
// through the outbox like everything else, so to the linked person and nobody else. How one went stands in `telegram_tells`;
// the triggers of its migration keep that in step with the outbox.

const HOUR_MS = 60 * 60_000
export const TELLS_MOST = { hour: 10, day: 30 } as const
const AGE_MS = { hour: HOUR_MS, day: 24 * HOUR_MS } as const
/** So much of it goes there. */
export const TELL_MAX = 1500

const FULL = {
  hour: `Your agents wrote to you ${TELLS_MOST.hour} times within an hour, the most that Score sends. What else they have to say is in Score.`,
  day: `Your agents wrote to you ${TELLS_MOST.day} times within a day, the most that Score sends. What else they have to say is in Score.`,
} as const

const before = (now: string, ms: number) => new Date(Date.parse(now) - ms).toISOString()

/** The person's choice for each agent; the main agent may, and the others may not, until they say something else. */
export function writersOf(sqlite: DatabaseSync): TelegramSetting['writers'] {
  const chosen = new Map(
    sqlite
      .prepare('SELECT agent_id, may FROM telegram_writers')
      .all()
      .map((row) => [String(row['agent_id']), row['may'] === 1]),
  )
  const main = mainAgent(sqlite)?.agentId
  return readAgentNames(sqlite).map(({ id: agentId, name }) => ({
    ...{ agentId, name, may: chosen.get(agentId) ?? agentId === main },
  }))
}

/** What still waits of these ends, unless Telegram was asked already. */
const endThose = (sqlite: DatabaseSync, agentId: string | null) =>
  sqlite
    .prepare(
      `UPDATE telegram_outbox SET state = 'dropped', body = '{}' WHERE state = 'waiting' AND begun_at IS NULL
         AND tell_id IN (SELECT id FROM telegram_tells WHERE ?1 IS NULL OR agent_id = ?1)`,
    )
    .run(agentId)
export function setAgentsWrite(sqlite: DatabaseSync, on: boolean): void {
  sqlite.prepare('UPDATE telegram_bot SET agents_write = ?').run(on ? 1 : 0)
  if (!on) endThose(sqlite, null)
}
export function setWriter(
  sqlite: DatabaseSync,
  { agentId, may }: { agentId: string; may: boolean },
): void {
  if (!readAgentNames(sqlite).some(({ id }) => id === agentId))
    throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
  sqlite
    .prepare(
      'INSERT INTO telegram_writers (agent_id, may) VALUES (?, ?) ON CONFLICT (agent_id) DO UPDATE SET may = excluded.may',
    )
    .run(agentId, may ? 1 : 0)
  if (!may) endThose(sqlite, agentId)
}

const AT = 'Settings › Connections › Telegram'
export function assertMayTell(sqlite: DatabaseSync, agentId: string): void {
  const bot = botOf(sqlite)
  if (!bot?.person)
    throw new HttpError(
      409,
      'not_linked',
      `Telegram isn’t linked. Tell the person in one sentence that they can link it in ${AT}.`,
    )
  if (!bot.agentsWrite)
    throw new HttpError(
      403,
      'switched_off',
      `The person switched off that agents write to them on Telegram. They can switch it on in ${AT}, “Agents may write to me”.`,
    )
  if (writersOf(sqlite).find((one) => one.agentId === agentId)?.may !== true)
    throw new HttpError(
      403,
      'switched_off',
      `You aren’t on the list of agents that may write to the person on Telegram. They can add you in ${AT}, “Agents may write to me”.`,
    )
  if (workPaused(sqlite, agentId))
    throw new HttpError(409, 'paused', 'You are paused, so nothing goes to Telegram now.')
}

/** Which limit is reached. All agents together, by the rows themselves: an unlink or a restart gives nobody a new count. */
function fullPer(sqlite: DatabaseSync, now: string): 'hour' | 'day' | null {
  const since = (per: 'hour' | 'day') =>
    Number(
      sqlite
        .prepare('SELECT count(*) AS n FROM telegram_tells WHERE at > ?')
        .get(before(now, AGE_MS[per]))?.['n'],
    )
  if (since('day') >= TELLS_MOST.day) return 'day'
  return since('hour') >= TELLS_MOST.hour ? 'hour' : null
}
/** One line for as long as that limit looks back. */
function sayFull(sqlite: DatabaseSync, per: 'hour' | 'day', now: string): void {
  const said = sqlite
    .prepare('SELECT 1 FROM telegram_outbox WHERE origin LIKE ? AND created_at > ?')
    .get(`tells-full:${per}:%`, before(now, AGE_MS[per]))
  if (said === undefined)
    putOutbox(
      sqlite,
      { origin: `tells-full:${per}:${now}`, body: { kind: 'text', text: FULL[per] } },
      now,
    )
}

/** Who writes from where, in one line that no name can break. */
function headOf(sqlite: DatabaseSync, { agentId, roomId }: Tell): string {
  const agent = nameOf(sqlite, agentId)
  const chat = chatName(sqlite, roomId)
  const line = promptLine(chat === agent ? agent : `${agent} in ${chat}`)
  return line.slice(0, 200).toWellFormed()
}
export function textFor(sqlite: DatabaseSync, tell: Tell) {
  const [first = '', ...rest] = pieces(tell.text, TELL_MAX)
  const text = [
    `${headOf(sqlite, tell)}:`,
    first,
    ...(rest.length > 0 ? ['… The rest is in Score.'] : []),
    ...(tell.outside ? ['This chat holds words from mail or the web.'] : []),
  ].join('\n\n')
  // Marked as code, an address is shown as it is written and can't be pressed.
  return { text, ...(tell.outside ? { entities: asWritten(text) } : {}) }
}

const IdRow = z.object({ id: z.string() }).optional()
export const putTell: TellPhone['put'] = (sqlite, tell, now) => {
  const { agentId, turnId, roomId, jobId, messageId, files } = tell
  const digest = createHash('sha256')
    .update(JSON.stringify([tell.text, files]))
    .digest('hex')
  const same = IdRow.parse(
    sqlite
      .prepare('SELECT id FROM telegram_tells WHERE turn_id = ? AND digest = ?')
      .get(turnId, digest),
  )
  if (same) return { put: 'before', id: same.id }
  const per = fullPer(sqlite, now)
  if (per !== null) {
    sayFull(sqlite, per, now)
    return { put: 'full', per }
  }
  const id = randomUUID()
  sqlite
    .prepare(
      'INSERT INTO telegram_tells (id, agent_id, room_id, job_id, turn_id, message_id, digest, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(id, agentId, roomId, jobId, turnId, messageId, digest, now)
  const place = { roomId, jobId }
  const origin = `tell:${id}`
  const body = { kind: 'text', ...textFor(sqlite, tell) } as const
  const after = putOutbox(sqlite, { origin, body, place, tellId: id }, now)
  for (const [n, path] of files.entries()) {
    const name = path.split('/').pop() || 'file'
    const file = { kind: 'file', name, from: { agentId, path } } as const
    putOutbox(sqlite, { origin: `${origin}:${n + 1}`, body: file, place, after, tellId: id }, now)
  }
  return { put: 'new', id }
}

const StateRow = z.object({ state: z.enum(['waits', 'sent', 'ended', 'unknown']) }).optional()
export const stateOfTell = (sqlite: DatabaseSync, id: string): TellState =>
  StateRow.parse(sqlite.prepare('SELECT state FROM telegram_tells WHERE id = ?').get(id))?.state ??
  'ended'

/** The agent whose message this is, there: an answer to it is for that agent. */
export function tellerOf(sqlite: DatabaseSync, telegramId: number | null): string | null {
  const row = sqlite
    .prepare(
      `SELECT t.agent_id AS id FROM telegram_outbox o JOIN telegram_tells t ON t.id = o.tell_id WHERE o.telegram_id = ?`,
    )
    .get(telegramId)
  const id = IdRow.parse(row)?.id
  return readAgentNames(sqlite).some((agent) => agent.id === id) ? id! : null
}

const Unshown = z.array(
  z.object({
    ...{ id: z.string(), message_id: z.string(), room_id: z.string() },
    ...{ state: z.string(), parts: z.string().nullable() },
  }),
)
export const someUnshown = (sqlite: DatabaseSync): boolean =>
  sqlite.prepare('SELECT 1 FROM telegram_tells WHERE shown != state LIMIT 1').get() !== undefined
/** Their messages in Score say how they went. */
export function showTells(sqlite: DatabaseSync, now: string): DomainEventDraft[] {
  const rows = Unshown.parse(
    sqlite
      .prepare(
        `SELECT t.id, t.message_id, t.room_id, t.state, m.parts FROM telegram_tells t
         LEFT JOIN messages m ON m.id = t.message_id AND m.deleted_at IS NULL WHERE t.shown != t.state`,
      )
      .all(),
  )
  return rows.flatMap(({ id, message_id: messageId, room_id: roomId, state, parts: stored }) => {
    sqlite.prepare('UPDATE telegram_tells SET shown = ? WHERE id = ?').run(state, id)
    if (stored === null) return []
    const parts = (JSON.parse(stored) as MessagePart[]).map((part) =>
      part.kind === 'text' && part.toTelegram ? { ...part, toTelegram: state } : part,
    ) as MessagePart[]
    sqlite
      .prepare('UPDATE messages SET parts = ?, updated_at = ?, version = version + 1 WHERE id = ?')
      .run(JSON.stringify(parts), now, messageId)
    return [{ type: 'message.updated' as const, data: { roomId, messageId, parts } }]
  })
}

/** Before Telegram is asked. False: it was taken back meanwhile. */
export const beginTell = (sqlite: DatabaseSync, n: number, now: string): boolean =>
  Number(
    sqlite
      .prepare("UPDATE telegram_outbox SET begun_at = ? WHERE n = ? AND state = 'waiting'")
      .run(now, n).changes,
  ) === 1
/** Telegram said no, so it isn't there: it may be tried again. */
export const unbeginTell = (sqlite: DatabaseSync, n: number) =>
  sqlite.prepare('UPDATE telegram_outbox SET begun_at = NULL WHERE n = ?').run(n)
/** Nobody can say whether it arrived. Twice is worse than a line in Score, so it isn't sent again. */
export function leaveTell(
  sqlite: DatabaseSync,
  { n, origin, tellId }: { n: number; origin: string; tellId: string },
): void {
  if (origin === `tell:${tellId}`)
    sqlite
      .prepare("UPDATE telegram_tells SET state = 'unknown' WHERE id = ? AND state = 'waits'")
      .run(tellId)
  sqlite.prepare("UPDATE telegram_outbox SET state = 'dropped', body = '{}' WHERE n = ?").run(n)
}

/** Under a message that comes late. */
export function lateLine(writtenAt: string, now: number): string {
  const hours = Math.floor((now - Date.parse(writtenAt)) / HOUR_MS)
  if (now - Date.parse(writtenAt) <= HOUR_MS) return ''
  return `\n\nLate: this was written ${hours === 1 ? 'more than an hour' : `more than ${hours} hours`} ago.`
}
