import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { TelegramSendSchema, type TelegramSend } from '@score/contract'
import { z } from 'zod'
import { IncomingSchema, PressedSchema, type Incoming, type Pressed } from './updates.ts'

// The tables of the bot: the bot and its link, and what came and waits. `outbox.ts` has what goes out.

const BotSchema = z
  .object({
    key_sealed: z.string(),
    bot_id: z.number(),
    username: z.string(),
    name: z.string(),
    next_update: z.number().nullable(),
    last_update_at: z.string().nullable(),
    trouble: z.enum(['webhook', 'refused', 'blocked']).nullable(),
    quiet_until: z.string().nullable(),
    room_id: z.string().nullable(),
    send: TelegramSendSchema,
    send_since: z.string(),
    may_decide: z.literal([0, 1]),
    agents_write: z.literal([0, 1]),
    code_hash: z.string().nullable(),
    code_until: z.string().nullable(),
    asked_id: z.number().nullable(),
    asked_name: z.string().nullable(),
    asked_at: z.string().nullable(),
    bare_start_at: z.string().nullable(),
    user_id: z.number().nullable(),
    user_name: z.string().nullable(),
    linked_at: z.string().nullable(),
    strangers: z.number(),
  })
  .transform((row) => ({
    ...{ keySealed: row.key_sealed, botId: row.bot_id, username: row.username, name: row.name },
    ...{ nextUpdate: row.next_update, lastUpdateAt: row.last_update_at, trouble: row.trouble },
    ...{ quietUntil: row.quiet_until, roomId: row.room_id, send: row.send },
    ...{ sendSince: row.send_since, approvals: row.may_decide === 1 },
    agentsWrite: row.agents_write === 1,
    code: row.code_hash === null ? null : { hash: row.code_hash, until: row.code_until! },
    asked:
      row.asked_id === null
        ? null
        : { id: row.asked_id, name: row.asked_name ?? '', at: row.asked_at! },
    person: row.user_id === null ? null : { id: row.user_id, name: row.user_name ?? '' },
    strangers: row.strangers,
    /** Somebody pressed Start without the link, since the last code was made. */
    bareStart: row.bare_start_at !== null,
  }))
export type Bot = z.infer<typeof BotSchema>
export type Trouble = NonNullable<Bot['trouble']>

export function botOf(sqlite: DatabaseSync): Bot | null {
  const row = sqlite.prepare('SELECT * FROM telegram_bot').get()
  return row === undefined ? null : BotSchema.parse(row)
}

const set = (sqlite: DatabaseSync, change: string, ...values: SQLInputValue[]) =>
  Number(sqlite.prepare(`UPDATE telegram_bot SET ${change}`).run(...values).changes) > 0

/** A new token of the same bot keeps the link; another bot starts from nothing. */
export function saveBot(
  sqlite: DatabaseSync,
  bot: { id: number; username: string; name: string },
  { sealed, webhook, now }: { sealed: string; webhook: boolean; now: string },
): void {
  const trouble = webhook ? 'webhook' : null
  if (botOf(sqlite)?.botId === bot.id) {
    const change = 'key_sealed = ?, username = ?, name = ?, trouble = ?, quiet_until = NULL'
    set(sqlite, change, sealed, bot.username, bot.name, trouble)
    return
  }
  forgetBot(sqlite)
  sqlite
    .prepare(
      `INSERT INTO telegram_bot (one, key_sealed, bot_id, username, name, trouble, send_since) VALUES (1, ?, ?, ?, ?, ?, ?)`,
    )
    .run(sealed, bot.id, bot.username, bot.name, trouble, now)
}
export function forgetBot(sqlite: DatabaseSync): void {
  sqlite.prepare('DELETE FROM telegram_bot').run()
}

export const setTrouble = (sqlite: DatabaseSync, trouble: Trouble | null) =>
  set(sqlite, 'trouble = ?', trouble)
export const setRoom = (sqlite: DatabaseSync, roomId: string | null) =>
  set(sqlite, 'room_id = ?', roomId)
/** What waited before is no news. */
export const setSend = (sqlite: DatabaseSync, send: TelegramSend, now: string) =>
  set(sqlite, 'send_since = CASE send WHEN ? THEN send_since ELSE ? END, send = ?', send, now, send)
export const setApprovals = (sqlite: DatabaseSync, on: boolean) =>
  set(sqlite, on ? 'may_decide = iif(user_id IS NULL, 0, 1)' : 'may_decide = 0')
/** Never earlier than somebody else has set it: words and files go at the same time. */
export const setQuiet = (sqlite: DatabaseSync, until: string) =>
  set(sqlite, "quiet_until = max(coalesce(quiet_until, ''), ?)", until)
export const setNext = (sqlite: DatabaseSync, next: number, now: string) =>
  set(sqlite, 'next_update = ?, last_update_at = ?', next, now)
export const countStranger = (sqlite: DatabaseSync) => set(sqlite, 'strangers = strangers + 1')
export const setBareStart = (sqlite: DatabaseSync, now: string) =>
  set(sqlite, 'bare_start_at = ?', now)
export const countBroken = (sqlite: DatabaseSync) => set(sqlite, 'broken = broken + 1')

export const setCode = (sqlite: DatabaseSync, hash: string, until: string) =>
  set(
    sqlite,
    `code_hash = ?, code_until = ?, asked_id = NULL, asked_name = NULL, asked_at = NULL,
     bare_start_at = NULL`,
    ...[hash, until],
  )
/** The code goes with its first use. */
export const setAsked = (
  sqlite: DatabaseSync,
  { id, name }: { id: number; name: string },
  now: string,
) =>
  set(
    sqlite,
    'code_hash = NULL, code_until = NULL, asked_id = ?, asked_name = ?, asked_at = ?',
    ...[id, name, now],
  )
export const clearAsked = (sqlite: DatabaseSync) =>
  set(
    sqlite,
    'code_hash = NULL, code_until = NULL, asked_id = NULL, asked_name = NULL, asked_at = NULL',
  )
/** Whoever sent the code becomes the linked person. */
export const setPerson = (sqlite: DatabaseSync, now: string) =>
  set(
    sqlite,
    `user_id = asked_id, user_name = asked_name, linked_at = ?, send_since = ?, may_decide = 0,
     asked_id = NULL, asked_name = NULL, asked_at = NULL`,
    ...[now, now],
  )
/** With the link goes all that waited (triggers of its migration). */
export const clearPerson = (sqlite: DatabaseSync) =>
  set(
    sqlite,
    `user_id = NULL, user_name = NULL, linked_at = NULL, may_decide = 0, quiet_until = NULL,
     code_hash = NULL, code_until = NULL`,
  )

/** False: this one was taken before. */
export const takeOnce = (sqlite: DatabaseSync, updateId: number, now: string): boolean =>
  Number(
    sqlite
      .prepare('INSERT INTO telegram_taken (update_id, at) VALUES (?, ?) ON CONFLICT DO NOTHING')
      .run(updateId, now).changes,
  ) === 1

const InboxSchema = z
  .object({
    n: z.number(),
    user_id: z.number(),
    telegram_id: z.number(),
    what: z.string().transform((text) => JSON.parse(text) as unknown),
    album: z.string().nullable(),
    sent_at: z.string(),
    arrived_at: z.string(),
    state: z.enum(['new', 'asks', 'yes']),
    room_id: z.string().nullable(),
    job_id: z.string().nullable(),
    tries: z.number(),
    next_at: z.string().nullable(),
  })
  .transform((row) => ({
    ...{ n: row.n, userId: row.user_id, telegramId: row.telegram_id, album: row.album },
    what: z.discriminatedUnion('kind', [IncomingSchema, PressedSchema]).parse(row.what),
    ...{ sentAt: Date.parse(row.sent_at), arrivedAt: Date.parse(row.arrived_at) },
    ...{ state: row.state, tries: row.tries },
    /** The chat that "Still do this?" named. */
    place: row.room_id === null ? null : { roomId: row.room_id, jobId: row.job_id },
    nextAt: row.next_at === null ? 0 : Date.parse(row.next_at),
  }))
export type InboxRow = z.infer<typeof InboxSchema>
export type InboxMessage = InboxRow & { what: Incoming }
export type InboxPress = InboxRow & { what: Pressed }

export function putInbox(
  sqlite: DatabaseSync,
  row: {
    kind: 'press' | 'control' | 'message'
    userId: number
    telegramId: number
    what: Incoming | Pressed
    album: string | null
    sentAt: string
  },
  now: string,
): void {
  sqlite
    .prepare(
      `INSERT INTO telegram_inbox (kind, user_id, telegram_id, what, album, sent_at, arrived_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...[row.kind, row.userId, row.telegramId, JSON.stringify(row.what), row.album, row.sentAt],
      now,
    )
}
// Each kind is read by itself (RT.U5-2, 4): a press, /stop and /status never wait for a message, and one that waits for the
// person's yes, for its next try or for its files stands in nobody's way.
const rowsOf = (sqlite: DatabaseSync, where: string, ...values: SQLInputValue[]): InboxRow[] =>
  z
    .array(InboxSchema)
    .parse(sqlite.prepare(`SELECT * FROM telegram_inbox WHERE ${where}`).all(...values))
export const nextPress = (sqlite: DatabaseSync): InboxPress | undefined =>
  rowsOf(sqlite, "kind = 'press' ORDER BY n LIMIT 1")[0] as InboxPress | undefined
export const nextControl = (sqlite: DatabaseSync): InboxMessage | undefined =>
  rowsOf(sqlite, "kind = 'control' ORDER BY n LIMIT 1")[0] as InboxMessage | undefined
/** The messages that can be dealt with now, but for the `busy` ones. The first ones are enough. */
export const readyMessages = (
  sqlite: DatabaseSync,
  now: string,
  busy: readonly number[],
): InboxMessage[] =>
  rowsOf(
    sqlite,
    `kind = 'message' AND state != 'asks' AND (next_at IS NULL OR next_at <= ?)
       AND n NOT IN (SELECT value FROM json_each(?)) ORDER BY n LIMIT 100`,
    ...[now, JSON.stringify(busy)],
  ) as InboxMessage[]
/** Everything from before `n` that no answer was asked for: what /stop takes away. A yes counts by its own place. */
export const messagesBefore = (sqlite: DatabaseSync, n: number): InboxMessage[] =>
  rowsOf(
    sqlite,
    "kind = 'message' AND state != 'asks' AND coalesce(yes_n, n) < ? ORDER BY n",
    n,
  ) as InboxMessage[]
/** When the next try of any message is due. */
export function nextTry(sqlite: DatabaseSync, now: string): number | null {
  const row = sqlite
    .prepare("SELECT min(next_at) AS at FROM telegram_inbox WHERE state != 'asks' AND next_at > ?")
    .get(now)
  const { at } = z.object({ at: z.string().nullable() }).parse(row)
  return at === null ? null : Date.parse(at)
}
export const stillThere = (sqlite: DatabaseSync, ns: readonly number[]): boolean =>
  rowsOf(sqlite, 'n IN (SELECT value FROM json_each(?))', JSON.stringify(ns)).length === ns.length
/** All of them, or none: false when one has gone (the link ended meanwhile). */
export function dropInbox(sqlite: DatabaseSync, ns: readonly number[]): boolean {
  const { changes } = sqlite
    .prepare('DELETE FROM telegram_inbox WHERE n IN (SELECT value FROM json_each(?))')
    .run(JSON.stringify(ns))
  return Number(changes) === ns.length
}
const setInboxState = (
  sqlite: DatabaseSync,
  ns: readonly number[],
  state: InboxRow['state'],
): boolean =>
  Number(
    sqlite
      .prepare('UPDATE telegram_inbox SET state = ? WHERE n IN (SELECT value FROM json_each(?))')
      .run(state, JSON.stringify(ns)).changes,
  ) === ns.length
/** The press `yes` lets them go on. */
export const allowInbox = (sqlite: DatabaseSync, ns: readonly number[], yes: number): boolean =>
  setInboxState(sqlite, ns, 'yes') &&
  Number(
    sqlite
      .prepare('UPDATE telegram_inbox SET yes_n = ? WHERE n IN (SELECT value FROM json_each(?))')
      .run(yes, JSON.stringify(ns)).changes,
  ) === ns.length
/** They wait for "Still do this?", which names this chat. */
export const askInbox = (
  sqlite: DatabaseSync,
  ns: readonly number[],
  { roomId, jobId }: { roomId: string; jobId: string | null },
): boolean =>
  setInboxState(sqlite, ns, 'asks') &&
  Number(
    sqlite
      .prepare(
        'UPDATE telegram_inbox SET room_id = ?, job_id = ? WHERE n IN (SELECT value FROM json_each(?))',
      )
      .run(roomId, jobId, JSON.stringify(ns)).changes,
  ) === ns.length
export const retryInbox = (sqlite: DatabaseSync, ns: readonly number[], nextAt: string): void => {
  sqlite
    .prepare(
      `UPDATE telegram_inbox SET tries = tries + 1, next_at = ? WHERE n IN (SELECT value FROM json_each(?))`,
    )
    .run(nextAt, JSON.stringify(ns))
}

const count = (sqlite: DatabaseSync, sql: string) =>
  z.object({ n: z.number() }).parse(sqlite.prepare(sql).get()).n
export const queued = (sqlite: DatabaseSync): number =>
  count(
    sqlite,
    `SELECT (SELECT count(*) FROM telegram_inbox) +
            (SELECT count(*) FROM telegram_outbox WHERE state = 'waiting') AS n`,
  )

const DAY_MS = 24 * 60 * 60_000
/** Telegram keeps an update for 24 hours; a job may take days, and an answer to an old message still finds its chat. */
const KEEP = { taken: 3 * DAY_MS, asked: 14 * DAY_MS, sent: 30 * DAY_MS }
export function tidyTelegram(sqlite: DatabaseSync, now: number): void {
  const before = (age: number) => new Date(now - age).toISOString()
  const at = new Date(now).toISOString()
  sqlite.prepare('DELETE FROM telegram_taken WHERE at < ?').run(before(KEEP.taken))
  sqlite.prepare('DELETE FROM telegram_asked WHERE at < ?').run(before(KEEP.asked))
  sqlite
    .prepare("DELETE FROM telegram_outbox WHERE state != 'waiting' AND created_at < ?")
    .run(before(KEEP.sent))
  sqlite
    .prepare("DELETE FROM telegram_tells WHERE state != 'waits' AND shown = state AND at < ?")
    .run(before(KEEP.sent))
  sqlite.prepare('DELETE FROM telegram_buttons WHERE ends_at < ?').run(before(KEEP.sent))
  sqlite
    .prepare('UPDATE telegram_bot SET code_hash = NULL, code_until = NULL WHERE code_until < ?')
    .run(at)
}
