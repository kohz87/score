import type { ScoreDb } from '../db/index.ts'
import { TelegramError, type Telegram } from './api.ts'
import type { ReadFile } from './files.ts'
import {
  changeOut,
  dropOut,
  markSent,
  nextOut,
  putOutbox,
  telegramIdOf,
  triedOut,
  type OutRow,
} from './outbox.ts'
import { botOf, setQuiet } from './store.ts'

// One message at a time goes to the chat, in the order they were written down (RT.U5-2 c, f). It is marked once Telegram has
// taken it: a crash in between sends it twice, and never not at all.

/** Telegram's own advice for one chat. */
export const PACE_MS = 1000
const BACK_OFF_MS = 2000
const BACK_OFF_MAX_MS = 60_000
/** Without a number of its own, Telegram's "too many" waits this long. */
const BUSY_MS = 30_000
const NOT_SENT = 'Something for you couldn’t be sent here. It is in Score.'

export interface SendDeps {
  db: ScoreDb
  clock: () => number
  readFile: ReadFile
}
const iso = (at: number) => new Date(at).toISOString()

/**
 * Sends the first message that waits, when it may go now. A number: until when to wait; false: nothing waits; a `TelegramError`
 * comes back when Telegram refused, so that whoever calls counts it.
 */
export async function sendOnce(
  { db, clock, readFile }: SendDeps,
  telegram: Telegram,
  signal: AbortSignal,
): Promise<true | false | number | TelegramError> {
  const now = clock()
  const { bot, row } = db.read((sqlite) => ({ bot: botOf(sqlite), row: nextOut(sqlite) }))
  if (!bot?.person || !row) return false
  const quiet = bot.quietUntil === null ? 0 : Date.parse(bot.quietUntil)
  if (quiet > now) return quiet
  // Written down before it is sent: a crash must not be a way to send faster.
  db.tx((sqlite) => setQuiet(sqlite, iso(now + PACE_MS)))
  try {
    const telegramId = await deliver({ db, readFile }, telegram, bot.person.id, row, signal)
    const at = clock()
    db.tx((sqlite) => {
      markSent(sqlite, row.n, telegramId, iso(at))
      setQuiet(sqlite, iso(at + PACE_MS))
    })
    return true
  } catch (error) {
    if (signal.aborted || !(error instanceof TelegramError)) throw error
    return failed(db, row, error, clock())
  }
}

async function deliver(
  { db, readFile }: Pick<SendDeps, 'db' | 'readFile'>,
  telegram: Telegram,
  chat: number,
  { body }: OutRow,
  signal: AbortSignal,
): Promise<number | null> {
  switch (body.kind) {
    case 'text':
    case 'card': {
      const { text, entities, buttons, replyTo } = body
      return telegram.send(chat, { text, entities, buttons, replyTo }, signal)
    }
    case 'edit': {
      const id = db.read((sqlite) => telegramIdOf(sqlite, body.n))
      // Its card never got there.
      if (id === null) return telegram.send(chat, { text: body.text }, signal)
      await telegram.edit(chat, id, { text: body.text }, signal)
      return null
    }
    case 'file': {
      const file = await readFile(body)
      return typeof file === 'string'
        ? telegram.send(chat, { text: file }, signal)
        : telegram.sendFile(chat, file, signal)
    }
  }
}

function failed(
  db: ScoreDb,
  row: OutRow,
  error: TelegramError,
  now: number,
): number | TelegramError {
  const { body } = row
  // This message is what Telegram doesn't take: something it does takes its place, so that nothing is lost in silence.
  const isOdd = error.status === 400 || error.status === 413
  if (isOdd && !(body.kind === 'text' && body.text === NOT_SENT)) {
    db.tx((sqlite) => {
      if (body.kind === 'edit') {
        // Another message says it, when the one there can't be changed.
        dropOut(sqlite, row.n)
        const said = { kind: 'text', text: body.text } as const
        putOutbox(sqlite, { origin: `${row.origin}:new`, body: said }, iso(now))
      } else changeOut(sqlite, row.n, { kind: 'text', text: NOT_SENT })
    })
    return now + PACE_MS
  }
  const backOff = Math.min(BACK_OFF_MS * 2 ** Math.min(row.tries, 10), BACK_OFF_MAX_MS)
  const wait = error.retryAfterMs ?? (error.status === 429 ? BUSY_MS : backOff)
  db.tx((sqlite) => {
    triedOut(sqlite, row.n)
    setQuiet(sqlite, iso(now + Math.max(wait, PACE_MS)))
  })
  return error.kind === 'refused' ? error : now + wait
}
