import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../errors.ts'
import type { ScoreDb } from '../db/index.ts'
import { markStrangers, STRANGERS_SAID } from '../domain/connector-sign-in/strangers.ts'
import { chatName } from '../domain/plain-names.ts'
import type { postMessage } from '../http/rooms/post-message.ts'
import { DOWNLOAD_MAX, TelegramError, type TextToSend } from './api.ts'
import { nextBundle, tooMany, type Bundle } from './bundle.ts'
import { answerCommand, commandOf, PICK_FIRST } from './commands.ts'
import type { Downloads, Fetched } from './downloads.ts'
import { askAgain } from './old.ts'
import { forgot, putOutbox, type Place } from './outbox.ts'
import {
  botOf,
  dropInbox,
  nextControl,
  nextTry,
  readyMessages,
  retryInbox,
  stillThere,
  type InboxMessage,
} from './store.ts'
import { stopThere } from './stop.ts'
import { tellerOf } from './tells.ts'
import { calledName, placeFor } from './where.ts'

// What the person wrote in Telegram becomes a message in Score (RT.U5-2, 3 and 6 to 8). A message leaves the inbox in the
// transaction that stores what comes of it: after a crash it is either still there or was dealt with.

const HOUR_MS = 60 * 60_000
const TRIES = 5
const MESSAGE_MAX = 16_000

export const UNREAD = 'Score can’t read that yet. Nothing was started.'
export const OWN_WORDS =
  'Write what should be done with it: as its caption, or in a message right before you forward it.'
export const TOO_LATE =
  'This came more than an hour ago, so Score did nothing. Send it again if you still want it.'

export interface WorkDeps {
  db: ScoreDb
  clock: () => number
  post(
    roomId: string,
    body: Parameters<typeof postMessage>[2],
    from: NonNullable<Parameters<typeof postMessage>[3]>,
  ): ReturnType<typeof postMessage>
  stop(roomId: string, messageId: string): Promise<void>
  onError(error: unknown): void
}

/** The link ended, or /stop came, while this was worked on: nothing of it counts. */
class Gone extends Error {}

const nsOf = ({ rows }: Pick<Bundle, 'rows'>) => rows.map(({ n }) => n)
/** One answer, and the message is dealt with. */
function say(
  { db, clock }: WorkDeps,
  rows: readonly InboxMessage[],
  message: TextToSend | ((sqlite: DatabaseSync) => TextToSend),
  urgent = false,
): void {
  db.tx((sqlite) => {
    const ns = nsOf({ rows: [...rows] })
    if (!dropInbox(sqlite, ns)) return
    const what = typeof message === 'function' ? message(sqlite) : message
    const body = { kind: 'text', replyTo: rows[0]!.telegramId, ...what } as const
    putOutbox(sqlite, { origin: `said:${ns[0]}`, body, urgent }, new Date(clock()).toISOString())
  })
}
const isOld = ({ state, sentAt }: InboxMessage, now: number) =>
  state === 'new' && now - sentAt > HOUR_MS

/**
 * Deals with one thing: /stop and /status first, then a message whose files are here, then the message that has waited longest
 * and can go on. True: look again at once; a number: look again then; false: nothing waits.
 */
export async function workOnce(
  deps: WorkDeps,
  downloads: Downloads,
  /** Fetches the files of a message beside this. */
  bring: (bundle: Bundle, place: Place) => void,
): Promise<boolean | number> {
  const { db, clock } = deps
  const now = clock()
  const at = new Date(now).toISOString()
  const { bot, control } = db.read((sqlite) => ({
    bot: botOf(sqlite),
    control: nextControl(sqlite),
  }))
  if (!bot?.person) return false
  if (control) {
    if (isOld(control, now)) say(deps, [control], { text: TOO_LATE }, true)
    else if (commandOf(control.what.text) === 'stop')
      say(deps, [control], await stopThere(deps, bot, control, downloads), true)
    else say(deps, [control], (sqlite) => answerCommand(sqlite, bot, 'status', now), true)
    return true
  }
  const fetched = downloads.next()
  if (fetched) {
    await finish(deps, fetched)
    return true
  }
  const { next, retryAt } = db.read((sqlite) => ({
    next: nextBundle(
      readyMessages(sqlite, at, downloads.busy()),
      now,
      ({ files }) => files.length > 0 && downloads.full(),
    ),
    retryAt: nextTry(sqlite, at),
  }))
  if (!next || 'until' in next) return Math.min(next?.until ?? Infinity, retryAt ?? Infinity)
  const [first] = next.rows
  const answer = (text: string) => (say(deps, next.rows, { text }), true)
  const command = commandOf(next.text)
  if (command !== null) {
    if (isOld(first!, now)) return answer(TOO_LATE)
    say(deps, next.rows, (sqlite) => answerCommand(sqlite, bot, command, now))
    return true
  }
  if (next.unread) return answer(UNREAD)
  if (next.text.trim() === '') return answer(OWN_WORDS)
  if (tooMany(next)) return answer('That is more than 10 files. Send fewer at once.')
  // After a yes it goes where the question said, whatever was picked since.
  const place =
    first!.place ??
    db.read((sqlite) => placeFor(sqlite, bot, { replyTo: first!.what.replyTo, text: next.text }))
  if (!place) return answer(PICK_FIRST)
  if (next.files.some(({ size }) => size !== null && size > DOWNLOAD_MAX))
    return answer('A file is over 20 MB. Telegram doesn’t give it to Score.')
  if (isOld(first!, now)) {
    db.tx((sqlite) => askAgain(sqlite, bot, next, place, now))
    return true
  }
  if (next.files.length > 0) bring(next, place)
  else await finish(deps, { bundle: next, place, files: [], error: null })
  return true
}

/** Its files are here, or can't be had: it goes to the chat, is tried again later, or a line says that nothing was started. */
async function finish(deps: WorkDeps, { bundle, place, files, error }: Fetched): Promise<void> {
  const { db, clock, onError } = deps
  const [first] = bundle.rows
  const ns = nsOf(bundle)
  if (!db.read((sqlite) => stillThere(sqlite, ns))) return
  try {
    if (error !== null) throw error
    await toScore(deps, bundle, place, files)
  } catch (caught) {
    if (caught instanceof Gone) return
    const refused = caught instanceof TelegramError && caught.kind === 'refused'
    if (!(caught instanceof HttpError) && !refused && first!.tries + 1 < TRIES) {
      const wait = caught instanceof TelegramError ? (caught.retryAfterMs ?? 0) : 0
      const nextAt = clock() + Math.max(wait, 2000 * 2 ** first!.tries)
      db.tx((sqlite) => retryInbox(sqlite, ns, new Date(nextAt).toISOString()))
      return
    }
    if (!(caught instanceof HttpError) && !(caught instanceof TelegramError)) onError(caught)
    const why = caught instanceof HttpError ? ` ${caught.message}` : ''
    const text = `Score couldn’t take this, so nothing was started.${why}`.slice(0, 1000)
    say(deps, bundle.rows, { text })
  }
}

async function toScore(
  { db, clock, post }: WorkDeps,
  bundle: Bundle,
  place: Place,
  attachments: Fetched['files'],
): Promise<void> {
  const [first] = bundle.rows
  // An answer to what an agent wrote goes to that agent, unless they call another one.
  const teller =
    calledName(bundle.text) === null && db.read((sqlite) => tellerOf(sqlite, first!.what.replyTo))
  const { replyTo } = first!.what
  // Too old to know where it belongs: it went to the usual chat, and both ends say so.
  const lost =
    replyTo !== null &&
    first!.place === null &&
    calledName(bundle.text) === null &&
    db.read((sqlite) => forgot(sqlite, replyTo))
  const strangers = bundle.strangers && `${STRANGERS_SAID}\n\n${bundle.strangers}`
  const { notices = [] } = await post(
    place.roomId,
    {
      text: bundle.text.slice(0, MESSAGE_MAX).toWellFormed(),
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(place.jobId === null ? {} : { jobId: place.jobId }),
      ...(teller ? { to: [teller] } : {}),
    },
    {
      ...{ via: 'telegram', typed: {}, lostReply: lost },
      ...(strangers ? { strangers } : {}),
      also(sqlite: DatabaseSync, { id, roomId, jobId }, now) {
        if (!dropInbox(sqlite, nsOf(bundle))) throw new Gone('It isn’t waiting any more')
        sqlite
          .prepare(
            'INSERT INTO telegram_asked (message_id, telegram_id, room_id, job_id, at) VALUES (?, ?, ?, ?, ?)',
          )
          .run(id, first!.telegramId, roomId, jobId ?? null, now)
        if (bundle.fromStrangers && jobId) markStrangers(sqlite, { kind: 'job', id: jobId })
      },
    },
  )
  if (notices.length > 0 || lost)
    db.tx((sqlite) => {
      const where = lost
        ? [
            `Score no longer knows the message you answered, so your words went to ${chatName(sqlite, place.roomId)}.`,
          ]
        : []
      const body = { kind: 'text', text: [...where, ...notices].join('\n').slice(0, 2000) } as const
      const at = new Date(clock()).toISOString()
      if (botOf(sqlite)?.person)
        putOutbox(sqlite, { origin: `notices:${first!.n}`, body, place }, at)
    })
}
