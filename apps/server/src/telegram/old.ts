import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { Bundle } from './bundle.ts'
import { chatName } from '../domain/plain-names.ts'
import { makeButton, putOutbox, type Place } from './outbox.ts'
import { askInbox, dropInbox, type Bot } from './store.ts'

// What came while Score was off (RT.U5-2, 8): it is shown with the chat it would go to, and only a button starts it. After a
// day without one it is given up, and one line says so.

const DAY_MS = 24 * 60 * 60_000

export function askAgain(
  sqlite: DatabaseSync,
  bot: Bot,
  { rows, text: words, files }: Bundle,
  place: Place,
  now: number,
): void {
  const at = new Date(now).toISOString()
  const ns = rows.map(({ n }) => n)
  if (!askInbox(sqlite, ns, place)) return
  const button = { userId: bot.person!.id, kind: 'old', about: JSON.stringify(ns) } as const
  const endsAt = new Date(now + DAY_MS).toISOString()
  const data = makeButton(sqlite, { ...button, choice: 'yes', endsAt }, at)
  const quote = words.length > 500 ? `${words.slice(0, 500).toWellFormed().trimEnd()}…` : words
  const more =
    files.length > 0 ? `\n(${files.length === 1 ? '1 file' : `${files.length} files`})` : ''
  const text = `You wrote this more than an hour ago, for ${chatName(sqlite, place.roomId)}:\n\n${quote}${more}\n\nStill do this?`
  const buttons = [[{ text: 'Yes, do it', data }]]
  const body = { kind: 'text', text, buttons, replyTo: rows[0]!.telegramId } as const
  putOutbox(sqlite, { origin: `old:${ns[0]}`, body, place }, at)
}

/** Those whose button has ended. One line for all of them; an album is one message, as it was asked about. */
export function giveUpOld(sqlite: DatabaseSync, now: string): void {
  const ended = z.array(z.object({ about: z.string() })).parse(
    sqlite
      .prepare(
        `SELECT DISTINCT b.about FROM telegram_buttons b WHERE b.kind = 'old' AND b.used_at IS NULL AND b.ends_at <= ?
           AND EXISTS (SELECT 1 FROM telegram_inbox i, json_each(b.about) j WHERE i.n = j.value AND i.state = 'asks')`,
      )
      .all(now),
  )
  if (ended.length === 0) return
  for (const { about } of ended) dropInbox(sqlite, JSON.parse(about) as number[])
  const [first] = ended
  const which =
    ended.length === 1
      ? 'an old message of yours, so Score did nothing with it. Send it again if you still want it.'
      : `${ended.length} old messages of yours, so Score did nothing with them. Send them again if you still want them.`
  const body = { kind: 'text', text: `You didn’t say yes to ${which}` } as const
  putOutbox(sqlite, { origin: `gave-up:${first!.about}`, body }, now)
}
