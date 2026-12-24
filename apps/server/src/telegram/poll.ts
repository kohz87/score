import type { ScoreDb } from '../db/index.ts'
import { TelegramError, type Telegram } from './api.ts'
import { askedOf, codeOf } from './link.ts'
import { botOf, setTrouble, type Bot } from './store.ts'
import { inOrder, offsetOf, takeUpdate } from './take.ts'

// Fetching what came (long polling, RT.U5-2 b). Telegram is only asked while somebody is linked or may be: before that, what
// anybody writes to the bot stays there.

const BATCH = 50
/** So many refusals one after the other, and Score stops until the person says "again". */
export const REFUSALS = 3

export const listens = (bot: Bot, now: number): boolean =>
  (bot.trouble === null || bot.trouble === 'blocked') &&
  Boolean(bot.person ?? codeOf(bot, now) ?? askedOf(bot, now))

export interface PollDeps {
  db: ScoreDb
  clock: () => number
}
/** How many came, and whether any of them moves the line on. */
export async function pollOnce(
  { db, clock }: PollDeps,
  telegram: Telegram,
  bot: Bot,
  waitS: number,
  signal: AbortSignal,
): Promise<{ came: number; moved: boolean }> {
  const offset = offsetOf(bot, clock())
  let batch: unknown[]
  try {
    batch = await telegram.updates({ offset, waitS, limit: BATCH }, signal)
  } catch (error) {
    if (!(error instanceof TelegramError && error.kind === 'too_large')) throw error
    batch = await telegram.updates({ offset, waitS: 0, limit: 1 }, signal)
  }
  const updates = inOrder(batch)
  for (const update of updates)
    db.tx((sqlite) => {
      // Another bot was connected while this one was asked.
      if (botOf(sqlite)?.botId === bot.botId) takeUpdate(sqlite, update, clock())
    })
  return { came: updates.length, moved: updates.some(({ id }) => id !== null) }
}

/** Why Telegram refuses, as far as it says so: the numbers of its errors aren't promised. */
export async function stopAsking(
  db: ScoreDb,
  telegram: Telegram,
  bot: Bot,
  error: TelegramError,
  signal: AbortSignal,
): Promise<void> {
  const webhook = await telegram.hasWebhook(signal).catch(() => false)
  const trouble = webhook ? 'webhook' : error.status === 403 ? 'blocked' : 'refused'
  db.tx((sqlite) => {
    if (botOf(sqlite)?.keySealed === bot.keySealed) setTrouble(sqlite, trouble)
  })
}
