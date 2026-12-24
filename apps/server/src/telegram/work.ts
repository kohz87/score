import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../errors.ts'
import type { MediaStore } from '../media/store.ts'
import type { ScoreDb } from '../db/index.ts'
import { markStrangers, STRANGERS_SAID } from '../domain/connector-sign-in/strangers.ts'
import type { postMessage } from '../http/rooms/post-message.ts'
import { DOWNLOAD_MAX, TelegramError, type Telegram, type TextToSend } from './api.ts'
import { nextBundle, tooMany, type Bundle } from './bundle.ts'
import { answerCommand, commandOf, PICK_FIRST, runningIn } from './commands.ts'
import { makeButton, putOutbox, type Place } from './outbox.ts'
import {
  botOf,
  dropInbox,
  inbox,
  retryInbox,
  setInboxState,
  type Bot,
  type InboxMessage,
} from './store.ts'
import { chatName } from './waiting.ts'
import { placeFor } from './where.ts'

// What the person wrote in Telegram becomes a message in Score (RT.U5-2, 3 and 6 to 8). A message leaves the inbox in the
// transaction that stores what comes of it: after a crash it is either still there or was dealt with.

const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS
const TRIES = 5
const MESSAGE_MAX = 16_000

export const UNREAD = 'Score can’t read that yet.'
export const OWN_WORDS =
  'Write what should be done with it: as its caption, or in a message right before you forward it.'
export const TOO_LATE =
  'This came more than an hour ago, so Score did nothing. Send it again if you still want it.'

export interface WorkDeps {
  db: ScoreDb
  media: Pick<MediaStore, 'store'>
  clock: () => number
  post(
    roomId: string,
    body: Parameters<typeof postMessage>[2],
    from: NonNullable<Parameters<typeof postMessage>[3]>,
  ): ReturnType<typeof postMessage>
  stop(roomId: string, messageId: string): Promise<void>
  onError(error: unknown): void
}

/** The link ended while this was worked on: nothing of it counts. */
class Gone extends Error {}

/**
 * Deals with the message that has waited longest. True: look again at once; a number: look again then; false: nothing waits.
 */
export async function workOnce(
  deps: WorkDeps,
  telegram: Telegram,
  signal: AbortSignal,
): Promise<boolean | number> {
  const { db, clock } = deps
  const now = clock()
  const { bot, bundle } = db.read((sqlite) => ({
    bot: botOf(sqlite),
    bundle: nextBundle(
      inbox(sqlite).filter((row): row is InboxMessage => row.what.kind === 'message'),
      now,
    ),
  }))
  if (!bot?.person || !bundle) return false
  if ('until' in bundle) return bundle.until
  const [first] = bundle.rows
  const ns = bundle.rows.map(({ n }) => n)
  /** One answer, and the message is dealt with. */
  const say = (message: TextToSend, place?: Place | null) =>
    db.tx((sqlite) => {
      if (!dropInbox(sqlite, ns)) return
      const body = { kind: 'text', replyTo: first!.telegramId, ...message } as const
      putOutbox(sqlite, { origin: `said:${ns[0]}`, body, place }, new Date(now).toISOString())
    })
  const old = first!.state === 'new' && now - first!.sentAt > HOUR_MS
  const command = commandOf(bundle.text)
  if (command !== null) {
    if (old) return (say({ text: TOO_LATE }), true)
    const answer = db.tx((sqlite) => answerCommand(sqlite, bot, command, now))
    say(answer === 'stop' ? { text: await stopThere(deps, bot, first!) } : answer)
    return true
  }
  if (bundle.unread) return (say({ text: UNREAD }), true)
  if (bundle.text.trim() === '') return (say({ text: OWN_WORDS }), true)
  if (tooMany(bundle))
    return (say({ text: 'That is more than 10 files. Send fewer at once.' }), true)
  const place = db.read((sqlite) => placeFor(sqlite, bot, first!.what.replyTo))
  if (!place) return (say({ text: PICK_FIRST }), true)
  if (old) return (askAgain(db, bot, first!, ns, place, now), true)
  if (bundle.files.some(({ size }) => size !== null && size > DOWNLOAD_MAX))
    return (say({ text: 'A file is over 20 MB. Telegram doesn’t give it to Score.' }), true)
  try {
    await toScore(deps, telegram, bundle, place, signal)
  } catch (error) {
    if (signal.aborted) throw error
    if (error instanceof Gone) return true
    const again = !(error instanceof HttpError) && !(error instanceof TelegramError && error.kind === 'refused') // prettier-ignore
    if (again && first!.tries + 1 < TRIES) {
      const wait = error instanceof TelegramError ? (error.retryAfterMs ?? 0) : 0
      const nextAt = now + Math.max(wait, 2000 * 2 ** first!.tries)
      db.tx((sqlite) => retryInbox(sqlite, ns, new Date(nextAt).toISOString()))
      return nextAt
    }
    if (!(error instanceof HttpError) && !(error instanceof TelegramError)) deps.onError(error)
    const why = error instanceof HttpError ? ` ${error.message}` : ''
    say({ text: `Score couldn’t take this, so nothing was started.${why}`.slice(0, 1000) })
  }
  return true
}

/** It came while Score was off: it is shown, and only a button starts it. */
function askAgain(
  db: ScoreDb,
  bot: Bot,
  first: InboxMessage,
  ns: number[],
  place: Place,
  now: number,
): void {
  const at = new Date(now).toISOString()
  db.tx((sqlite) => {
    if (!setInboxState(sqlite, ns, 'asks')) return
    const button = { userId: bot.person!.id, kind: 'old', about: JSON.stringify(ns) } as const
    const endsAt = new Date(now + DAY_MS).toISOString()
    const data = makeButton(sqlite, { ...button, choice: 'yes', endsAt }, at)
    const words = first.what.text
    const quote = words.length > 500 ? `${words.slice(0, 500).toWellFormed().trimEnd()}…` : words
    const text = `You wrote this more than an hour ago, for ${chatName(sqlite, place.roomId)}:\n\n${quote}\n\nStill do this?`
    const buttons = [[{ text: 'Yes, do it', data }]]
    const body = { kind: 'text', text, buttons, replyTo: first.telegramId } as const
    putOutbox(sqlite, { origin: `old:${ns[0]}`, body, place }, at)
  })
}

async function toScore(
  { db, media, clock, post }: WorkDeps,
  telegram: Telegram,
  bundle: Bundle,
  place: Place,
  signal: AbortSignal,
): Promise<void> {
  const [first] = bundle.rows
  const attachments: { mediaId: string; name: string }[] = []
  // All of them, or nothing is started: an agent would work on half of what was meant.
  for (const { fileId, name, type } of bundle.files) {
    const bytes = await telegram.download(fileId, signal)
    const stored = media.store(bytes, type, name)
    attachments.push({ mediaId: stored.mediaId, name: name.slice(0, 200) })
  }
  const strangers = bundle.strangers && `${STRANGERS_SAID}\n\n${bundle.strangers}`
  const at = new Date(clock()).toISOString()
  const { notices } = await post(
    place.roomId,
    {
      text: bundle.text.slice(0, MESSAGE_MAX).toWellFormed(),
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(place.jobId === null ? {} : { jobId: place.jobId }),
    },
    {
      via: 'telegram',
      ...(strangers ? { strangers } : {}),
      also(sqlite: DatabaseSync, { id, roomId, jobId }, now) {
        const ns = bundle.rows.map(({ n }) => n)
        if (!dropInbox(sqlite, ns)) throw new Gone('The link ended')
        sqlite
          .prepare(
            'INSERT INTO telegram_asked (message_id, telegram_id, room_id, job_id, at) VALUES (?, ?, ?, ?, ?)',
          )
          .run(id, first!.telegramId, roomId, jobId ?? null, now)
        if (bundle.fromStrangers && jobId) markStrangers(sqlite, { kind: 'job', id: jobId })
      },
    },
  )
  if (notices?.length)
    db.tx((sqlite) => {
      const body = { kind: 'text', text: notices.join('\n').slice(0, 2000) } as const
      if (botOf(sqlite)?.person)
        putOutbox(sqlite, { origin: `notices:${first!.n}`, body, place }, at)
    })
}

async function stopThere(deps: WorkDeps, bot: Bot, { what }: InboxMessage): Promise<string> {
  const { db, stop, onError } = deps
  const place = db.read((sqlite) => placeFor(sqlite, bot, what.replyTo))
  if (!place) return PICK_FIRST
  const running = db.read((sqlite) => runningIn(sqlite, place))
  const chat = db.read((sqlite) => chatName(sqlite, place.roomId))
  if (running.length === 0) return `Nothing runs in ${chat}.`
  const ends = await Promise.allSettled(
    running.map(({ room_id: roomId, message_id: messageId }) => stop(roomId, messageId)),
  )
  const failed = ends.flatMap((end) => (end.status === 'rejected' ? [end.reason as unknown] : []))
  for (const error of failed) if (!(error instanceof HttpError)) onError(error)
  return failed.length === 0
    ? `Stopped what ran in ${chat}.`
    : `Not everything in ${chat} could be stopped. Look in Score.`
}
