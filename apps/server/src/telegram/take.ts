import type { DatabaseSync } from 'node:sqlite'
import { withoutKnownSecrets } from '../redact.ts'
import { commandOf } from './commands.ts'
import { isStart, takeCode } from './link.ts'
import { putOutbox } from './outbox.ts'
import {
  botOf,
  countBroken,
  countStranger,
  putInbox,
  setBareStart,
  setNext,
  setTrouble,
  takeOnce,
} from './store.ts'
import { readUpdate, type Incoming, type Pressed, type Update } from './updates.ts'

/** After a week without a message Telegram may number anew, from below what was taken. A day early is on the safe side. */
const RENUMBERED_MS = 6 * 24 * 60 * 60_000
export const EDITED = 'An edit in Telegram changes nothing in Score. Send it as a new message.'

/** What Telegram is told was taken. */
export const offsetOf = (
  { nextUpdate, lastUpdateAt }: { nextUpdate: number | null; lastUpdateAt: string | null },
  now: number,
): number | null =>
  lastUpdateAt === null || now - Date.parse(lastUpdateAt) > RENUMBERED_MS ? null : nextUpdate

/** A batch in the order of its numbers, so that no step forward passes over one that wasn't taken. */
export const inOrder = (batch: readonly unknown[]): Update[] =>
  batch.map(readUpdate).sort((a, b) => (a.id ?? -1) - (b.id ?? -1))

/**
 * One update, in one transaction: that it was taken, what it causes, and how far Telegram has been read (RT.U5-2 b). Whatever
 * isn't from the linked person in their private chat is only counted.
 */
export function takeUpdate(sqlite: DatabaseSync, update: Update, now: number): void {
  const bot = botOf(sqlite)
  if (!bot) return
  // Without a number it can't be told apart from the next time, nor be passed over by its number.
  if (update.id === null) return void countBroken(sqlite)
  const at = new Date(now).toISOString()
  const first = takeOnce(sqlite, update.id, at)
  setNext(sqlite, update.id + 1, at)
  if (!first || update.what === 'other') return
  if (update.what === 'broken') return void countBroken(sqlite)
  const { who, name, telegramId, what } = update
  if (who === null || who !== bot.person?.id) {
    const text = what !== 'edited' && what.kind === 'message' ? what.text : ''
    const isCode =
      who !== null && !bot.person && takeCode(sqlite, bot, { id: who, name, text }, now)
    if (isCode) return
    // The bot stays silent; the card says that the link is what counts.
    if (who !== null && !bot.person && isStart(text)) setBareStart(sqlite, at)
    countStranger(sqlite)
    return
  }
  // They write again, so they don't block the bot any more.
  if (bot.trouble === 'blocked') setTrouble(sqlite, null)
  if (what === 'edited') {
    const body = { kind: 'text', text: EDITED, replyTo: telegramId } as const
    putOutbox(sqlite, { origin: `edited:${telegramId}`, body }, at)
    return
  }
  const sentAt = new Date(update.sentAt ?? now).toISOString()
  const kept = { userId: who, telegramId, what: withoutKeys(what), album: update.album, sentAt }
  putInbox(sqlite, { kind: kindOf(what), ...kept }, at)
}

/** What stops work or only asks never waits for a message. /to keeps its place: it says where the next ones go. */
const kindOf = (what: Incoming | Pressed) =>
  what.kind === 'press'
    ? 'press'
    : ['stop', 'status'].includes(commandOf(what.text) ?? '')
      ? 'control'
      : 'message'

/** A key that Score knows goes no further, whoever typed it there. */
const withoutKeys = (what: Incoming | Pressed): Incoming | Pressed =>
  what.kind === 'press'
    ? what
    : {
        ...what,
        text: withoutKnownSecrets(what.text),
        strangers: withoutKnownSecrets(what.strangers),
        files: what.files.map((file) => ({ ...file, name: withoutKnownSecrets(file.name) })),
      }
