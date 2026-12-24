import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../errors.ts'
import { putOutbox } from './outbox.ts'
import { botOf, clearPerson, setAsked, setCode, setPerson, type Bot } from './store.ts'

// Who may write to the bot (RT.U5-2 a): whoever sends the code is only shown on the card; the person's yes there, with the
// security password, makes them the linked person. It goes by the number of the account, never by its name.

/** For the code, and then for the yes. */
export const LINK_MS = 10 * 60_000
const hashOf = (code: string) => createHash('sha256').update(code).digest('hex')

export const codeOf = (bot: Bot, now: number) =>
  bot.code && Date.parse(bot.code.until) > now ? bot.code : null
export const askedOf = (bot: Bot, now: number) =>
  bot.asked && Date.parse(bot.asked.at) + LINK_MS > now ? bot.asked : null

/** A new code; the one before counts no more. Shown once: Score keeps only its hash. */
export function newCode(sqlite: DatabaseSync, now: number): { code: string; until: string } {
  const bot = botOf(sqlite)
  if (!bot) throw new HttpError(409, 'conflict', 'Connect a bot first.')
  if (bot.person)
    throw new HttpError(409, 'conflict', 'Somebody is linked already. Unlink them first.')
  // 128 bits.
  const code = randomBytes(16).toString('base64url')
  const until = new Date(now + LINK_MS).toISOString()
  setCode(sqlite, hashOf(code), until)
  return { code, until }
}

/** Whether these words are the code, sent in its time. Then it is used up, whoever sent it. */
export const isStart = (text: string): boolean => /^\/start(?:@\w+)?(?:\s|$)/.test(text)
export function takeCode(
  sqlite: DatabaseSync,
  bot: Bot,
  from: { id: number; name: string; text: string },
  now: number,
): boolean {
  const code = codeOf(bot, now)
  const [, sent] = /^\/start(?:@\w+)? ([A-Za-z0-9_-]{22})$/.exec(from.text) ?? []
  if (!code || !sent) return false
  if (!timingSafeEqual(Buffer.from(hashOf(sent)), Buffer.from(code.hash))) return false
  return setAsked(sqlite, from, new Date(now).toISOString())
}

/** The person's yes to exactly the account that was on the card. */
export function confirmLink(sqlite: DatabaseSync, userId: number, now: number): void {
  const bot = botOf(sqlite)
  const asked = bot && askedOf(bot, now)
  if (!asked)
    throw new HttpError(409, 'conflict', 'Nobody waits to be linked any more. Make a new link.')
  if (asked.id !== userId)
    throw new HttpError(409, 'conflict', 'Another account waits now. Look at the card again.')
  const at = new Date(now).toISOString()
  setPerson(sqlite, at)
  const text = 'Connected to Score. Write here to your agents. /to picks which one.'
  putOutbox(sqlite, { origin: `linked:${at}`, body: { kind: 'text', text } }, at)
}

export const unlink = (sqlite: DatabaseSync): void => {
  clearPerson(sqlite)
}
