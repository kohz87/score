import type { ScoreDb } from '../db/index.ts'
import { redact } from '../redact.ts'
import { TelegramError, type Telegram } from './api.ts'
import { waitsFor } from './approval-text.ts'
import type { ReadFile } from './files.ts'
import {
  changeOut,
  dropOut,
  markSent,
  nextOut,
  putOutbox,
  telegramIdOf,
  triedOut,
  waitingBody,
  type Lane,
  type OutRow,
} from './outbox.ts'
import { botOf, setQuiet } from './store.ts'
import { beginTell, lateLine, leaveTell, unbeginTell } from './tells.ts'

// What goes to the chat (RT.U5-2 c, f): words in the order they were written down, and files beside them, so that a slow one
// holds up no answer. Both keep one second between any two. A message is marked once Telegram has taken it: a crash in between
// sends it twice, and never not at all. What an agent writes to the person goes the other way round (decision 231): at most once.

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
 * Sends the first one of a lane that waits, when it may go now. A number: until when to wait; false: nothing waits; a `TelegramError`
 * comes back when Telegram refused, so that whoever calls counts it.
 */
export async function sendOnce(
  { db, clock, readFile }: SendDeps,
  telegram: Telegram,
  lane: Lane,
  signal: AbortSignal,
): Promise<true | false | number | TelegramError> {
  const now = clock()
  const { person, row } = db.read((sqlite) => ({
    person: botOf(sqlite)?.person,
    row: nextOut(sqlite, lane),
  }))
  if (!person || !row) return false
  // Written down before it is sent: a crash must not be a way to send faster, nor the other lane.
  const quiet = db.tx((sqlite) => {
    const { quietUntil } = botOf(sqlite)!
    if (quietUntil !== null && Date.parse(quietUntil) > now) return Date.parse(quietUntil)
    setQuiet(sqlite, iso(now + PACE_MS))
    return null
  })
  if (quiet !== null) return quiet
  if (row.tellId !== null) {
    const { tellId } = row
    // The process ended while Telegram was asked.
    if (row.begun) return leave(db, { ...row, tellId }, now)
    try {
      // Finds out whether Telegram can be reached at all, with something that may be done twice.
      await telegram.typing(person.id, signal)
    } catch (error) {
      if (signal.aborted || !(error instanceof TelegramError)) throw error
      return failed(db, row, error, clock())
    }
    if (!db.tx((sqlite) => beginTell(sqlite, row.n, iso(clock())))) return true
  }
  try {
    const telegramId = await deliver({ db, clock, readFile }, telegram, person.id, row, signal)
    const at = clock()
    db.tx((sqlite) => {
      // Approvals were switched off while the question was on its way: it is taken back.
      const body = waitingBody(sqlite, row.n)
      markSent(sqlite, row.n, telegramId, iso(at))
      if (row.body.kind === 'card' && body?.kind === 'text') {
        const instead = { kind: 'edit', n: row.n, text: body.text } as const
        putOutbox(sqlite, { origin: `off:${row.n}`, body: instead, urgent: true }, iso(at))
      }
      setQuiet(sqlite, iso(at + PACE_MS))
    })
    return true
  } catch (error) {
    if (signal.aborted || !(error instanceof TelegramError)) throw error
    if (row.tellId !== null) {
      // Only an answer that says no means that it isn't there.
      const { status } = error
      if (status === null || status >= 500 || status < 400)
        return leave(db, { ...row, tellId: row.tellId }, clock())
      db.tx((sqlite) => unbeginTell(sqlite, row.n))
    }
    return failed(db, row, error, clock())
  }
}

/** It isn't sent again. Of a file a line says so; of the words, their message in Score. */
function leave(db: ScoreDb, row: OutRow & { tellId: string }, now: number): true {
  db.tx((sqlite) => {
    leaveTell(sqlite, row)
    if (row.body.kind !== 'file') return
    const text = `The file “${redact(row.body.name).slice(0, 200)}” may not have arrived. It is in Score.`
    putOutbox(sqlite, { origin: `${row.origin}:left`, body: { kind: 'text', text } }, iso(now))
  })
  return true
}

async function deliver(
  { db, clock, readFile }: SendDeps,
  telegram: Telegram,
  chat: number,
  { body, tellId, createdAt }: OutRow,
  signal: AbortSignal,
): Promise<number | null> {
  switch (body.kind) {
    case 'card': {
      const { entities, buttons } = body
      const text = `${body.text}\n${waitsFor(body.until, clock())}`
      return telegram.send(chat, { text, entities, buttons }, signal)
    }
    case 'text': {
      const { entities, buttons, replyTo } = body
      const text = body.text + (tellId === null ? '' : lateLine(createdAt, clock()))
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
      } else if (row.tellId !== null) {
        dropOut(sqlite, row.n)
        const said = { kind: 'text', text: NOT_SENT } as const
        putOutbox(sqlite, { origin: `${row.origin}:odd`, body: said }, iso(now))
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
