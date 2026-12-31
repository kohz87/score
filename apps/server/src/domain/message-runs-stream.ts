import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { ORCH_LIMITS } from '@score/contract'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { redact, withoutCutSecret } from '../redact.ts'
import { MessageRunSchema, type MessageRun } from './message-runs-turns.ts'
import { isLaterPart } from './reply-parts.ts'
import { updateMessage } from './rooms.ts'
import { markFirstOutput } from './run-speed.ts'

// Redaction matches whole patterns, but a run streams text in arbitrary chunks: a token, or a label and its value
// ("Authorization: Bearer" + "eyJ…", "api_key:" + value, a private key over many chunks), can arrive split. Text a
// later chunk could still turn into a secret is held back (not stored in the message, not emitted) until it settles
// or the run completes. The held text is sealed with a per-process key so raw fragments never sit on disk; after a
// restart it can't be opened and is dropped (at worst the last words of an interrupted reply).
const MAX_HELD = 8192
// The names as in `credentialKey`, also as a part of a longer one such as `api_key` or `DB_PASSWORD_2`.
const SECRET_CONTEXT =
  /(?:[=:]|(?:\b|_)(?:bearer|basic|key)|(?<![\w-])[\w-]*(?:authorization|token|secret|passw(?:or)?d|cookie|credential|(?:api|access|private)[_-]?key)[\w-]*)["']?\s*$/i
const OPEN_QUOTE = /[=:]\s*(["'])(?:(?!\1)[^\n])*$/
const lineStart = (text: string, index: number) => text.lastIndexOf('\n', index - 1) + 1

/** How much of `text` no later chunk can change: the rest stays held. */
function settledLength(text: string): number {
  let cut = 0
  for (let index = text.length - 1; index >= 0; index--)
    if (/\s/.test(text[index]!)) {
      cut = index + 1
      break
    }
  // A label that a value may still follow holds its whole line back.
  const from = Math.max(0, cut - 200)
  const context = SECRET_CONTEXT.exec(text.slice(from, cut))
  if (context) cut = Math.min(cut, lineStart(text, from + context.index))
  if (OPEN_QUOTE.test(text.slice(lineStart(text, cut), cut))) cut = lineStart(text, cut)
  // An unterminated PEM block holds everything from its start.
  const begin = text.lastIndexOf('-----BEGIN')
  if (begin !== -1 && !/-----END [A-Z0-9 ]+-----/.test(text.slice(begin)))
    cut = Math.min(cut, lineStart(text, begin))
  return cut
}
/** Whether a value on the next line would be hidden for what stands at the end of `text`: asked of the rules themselves. */
const NEXT = '\n\n= value '
const waitsForValue = (text: string) => !redact(text + NEXT).endsWith(NEXT)
/** Held text past the limit: true when it can't be kept back any longer. */
const overflows = (text: string, cut: number) => text.length - cut > MAX_HELD

const SEAL_KEY = randomBytes(32)
function seal(text: string): string {
  if (!text) return ''
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', SEAL_KEY, iv)
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
}
// null: sealed by an earlier process, so it can't be opened.
function unseal(value: string): string | null {
  if (!value) return ''
  try {
    const raw = Buffer.from(value, 'base64')
    const decipher = createDecipheriv('aes-256-gcm', SEAL_KEY, raw.subarray(0, 12))
    decipher.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}
// "!" marks a reply whose held text was lost to a restart: later chunks then leave an interior gap that only the
// run's final output can repair. "!" is not base64, so it can't collide with sealed text.
const LOST = '!'
// "~12:" before the sealed text: its first 12 characters stand at the end of the part above already (reply-split.ts). They are kept
// for what they say about the text that follows.
const SHOWN = /^~(\d+):/
export function readPending(value: string): { text: string; lost: boolean; shown: number } {
  const lost = value.startsWith(LOST)
  const mark = SHOWN.exec(value)
  const text = unseal(lost ? value.slice(1) : value.slice(mark?.[0].length ?? 0))
  return { text: text ?? '', lost: lost || text === null, shown: text ? Number(mark?.[1] ?? 0) : 0 }
}
const writePending = (text: string, lost: boolean, shown = 0) =>
  (lost ? LOST : shown > 0 && text ? `~${shown}:` : '') + seal(text)

/** What is to be shown of `text`, whose first `shown` characters are already: taken from the whole, so that a value is hidden as such. */
function unseen(text: string, shown: number, hide = redact): string {
  const all = hide(text)
  if (shown === 0) return all
  const before = redact(text.slice(0, shown))
  let same = 0
  while (same < before.length && before[same] === all[same]) same++
  return all.slice(same)
}

/** The reply goes on in another message: what was held for the one before is shown there, and says what follows here. */
export function holdAgain(sqlite: DatabaseSync, { turn_id, pending }: MessageRun): void {
  const held = readPending(pending)
  sqlite
    .prepare('UPDATE message_runs SET pending = ? WHERE turn_id = ?')
    .run(writePending(held.text, held.lost, held.text.length), turn_id)
}

export const withoutFirstLines = (text: string): string => text.replace(/^(?:[^\S\n]*\n)+/, '')

/** A new part of a reply doesn't begin with the empty line that would set its text off from the one above. */
function show(
  sqlite: DatabaseSync,
  { room_id: roomId, message_id: id }: MessageRun,
  piece: string,
  now: string,
): DomainEventDraft[] {
  const begins =
    /^\s/.test(piece) &&
    isLaterPart(sqlite, id) &&
    sqlite
      .prepare(
        `SELECT 1 FROM messages, json_each(parts) p WHERE messages.id = ? AND json_extract(p.value, '$.kind') = 'text'`,
      )
      .get(id) === undefined
  const text = begins ? withoutFirstLines(piece) : piece
  return text ? updateMessage(sqlite, roomId, id, text, now) : []
}

const REPLY_MARK = '\n[reply truncated]'

/**
 * An orchestration attempt's reply is bounded at the ingestion edge (PLAN 7.5): streamed text past the result limit is
 * dropped and flagged once, so a runaway agent cannot grow the room, the events or the run's storage reserve.
 */
export function clampReply(sqlite: DatabaseSync, mapping: MessageRun, piece: string): string {
  if (!mapping.orchestration_attempt_id || !piece) return piece
  const row = sqlite.prepare('SELECT parts FROM messages WHERE id = ?').get(mapping.message_id) as
    { parts: string } | undefined
  const current = row
    ? (JSON.parse(row.parts) as { kind: string; text?: string }[])
        .filter((part) => part.kind === 'text')
        .map((part) => part.text ?? '')
        .join('')
    : ''
  if (current.endsWith(REPLY_MARK)) return ''
  const room = ORCH_LIMITS.resultBytes - Buffer.byteLength(current)
  if (room <= 0) return REPLY_MARK
  if (Buffer.byteLength(piece) <= room) return piece
  let kept = ''
  for (const char of piece) {
    if (Buffer.byteLength(kept + char) > room) break
    kept += char
  }
  return kept + REPLY_MARK
}

export function appendRunMessage(
  sqlite: DatabaseSync,
  runId: string,
  append: string,
  now: string,
  /** `whole`: a finished block of text, and whatever follows begins with a new line, as the parsers of coding programs make it. */
  { whole = false }: { whole?: boolean } = {},
): DomainEventDraft[] {
  // The first reply text is the run's first output (time to first token), whether or not a message shows it.
  if (append.trim().length > 0) markFirstOutput(sqlite, runId, now)
  const value = sqlite.prepare('SELECT * FROM message_runs WHERE run_id = ?').get(runId)
  if (!value) return []
  const mapping = MessageRunSchema.parse(value)
  const held = readPending(mapping.pending)
  // The redaction context (a "Bearer " label, a PEM start) went with the lost held text, so a continuation can't be
  // redacted safely: show nothing more until the run's final output arrives and is redacted whole.
  if (held.lost) {
    sqlite
      .prepare('UPDATE message_runs SET pending = ? WHERE message_id = ?')
      .run(writePending('', true), mapping.message_id)
    return []
  }
  const text = held.text + append
  // A finished block shows its last word at once: what follows settles that much, a new line being the first thing it adds.
  const sure = settledLength(text)
  const settled =
    whole && !waitsForValue(text) && !waitsForValue(text.slice(sure))
      ? Math.max(sure, Math.min(text.length, settledLength(`${text}\n\n`)))
      : sure
  // Before that there is nothing to show, and what stands there still says what follows.
  const cut = settled > held.shown ? settled : 0
  // Too much unsettled text (an unterminated key block, a label whose value never ends): publishing it would lose the
  // context that marks it secret, and later chunks would follow unredacted. Fail closed: publish the settled part,
  // then nothing more until the run's final output arrives and is redacted whole (the "lost" path).
  if (overflows(text, cut)) {
    sqlite
      .prepare('UPDATE message_runs SET pending = ? WHERE message_id = ?')
      .run(writePending('', true), mapping.message_id)
    return cut > 0
      ? show(sqlite, mapping, clampReply(sqlite, mapping, unseen(text.slice(0, cut), held.shown)), now) // prettier-ignore
      : []
  }
  sqlite
    .prepare('UPDATE message_runs SET pending = ? WHERE message_id = ?')
    .run(writePending(text.slice(cut), held.lost, cut === 0 ? held.shown : 0), mapping.message_id)
  const piece = cut > 0 ? clampReply(sqlite, mapping, unseen(text.slice(0, cut), held.shown)) : ''
  return piece ? show(sqlite, mapping, piece, now) : []
}

export function flushHeld(
  sqlite: DatabaseSync,
  mapping: MessageRun,
  now: string,
  /** The reply may stop in the middle of a key: the first part of one Score holds isn't shown. */
  { mayBeCut = false }: { mayBeCut?: boolean } = {},
): DomainEventDraft[] {
  if (!mapping.pending) return []
  const { text: held, shown } = readPending(mapping.pending)
  sqlite
    .prepare("UPDATE message_runs SET pending = '' WHERE message_id = ?")
    .run(mapping.message_id)
  const hide = (text: string) => redact(mayBeCut ? withoutCutSecret(text) : text)
  const piece = held.length > shown ? clampReply(sqlite, mapping, unseen(held, shown, hide)) : ''
  return piece ? show(sqlite, mapping, piece, now) : []
}

/**
 * A run showed life (reasoning, a tool call, an approval, text): restart its reply's stall clock. Text is announced by
 * `message.delta` already, so only the other moves get a `message.progressed` event.
 */
export function noteRunProgress(
  sqlite: DatabaseSync,
  runId: string,
  at: string,
  { announce }: { announce: boolean },
): DomainEventDraft[] {
  const row = sqlite
    .prepare(
      `SELECT m.id, m.room_id FROM message_runs r JOIN messages m ON m.id = r.message_id
       WHERE r.run_id = ? AND m.streaming = 1`,
    )
    .get(runId) as { id: string; room_id: string } | undefined
  if (!row) return []
  // Only forwards: replayed or out-of-order events never move the clock back. At most one write per 5 s: the browser
  // follows live progress from the stream; the stored value only matters when a page loads.
  const throttle = new Date(Date.parse(at) - 5_000).toISOString()
  const changed = sqlite
    .prepare(
      'UPDATE messages SET progress_at = ? WHERE id = ? AND (progress_at IS NULL OR progress_at < ?)',
    )
    .run(at, row.id, throttle).changes
  return announce && changed
    ? [{ type: 'message.progressed', data: { roomId: row.room_id, messageId: row.id, at } }]
    : []
}

/** The clock of a silence is set again at most this often: a program can send many records a second. */
const HEARD_EVERY_MS = 5_000

/**
 * A coding program began to run or sent a record, whatever it holds: from now on it is silent, unless a step of it is open
 * (RT.CC-10). Every change is announced, so an open page and one that loads now count from the same time.
 */
export function noteProgramHeard(
  sqlite: DatabaseSync,
  runId: string,
  at: string,
  stepOpen: boolean,
): DomainEventDraft[] {
  const row = sqlite
    .prepare(
      `SELECT m.id, m.room_id, m.quiet_since,
         EXISTS (SELECT 1 FROM runs WHERE id = r.run_id AND status = 'waiting_for_approval') AS asks,
         EXISTS (SELECT 1 FROM coding_work WHERE run_id = r.run_id AND beside = 1) AS beside
       FROM message_runs r JOIN messages m ON m.id = r.message_id
       WHERE r.run_id = ? AND m.streaming = 1`,
    )
    .get(runId) as
    | { id: string; room_id: string; quiet_since: string | null; asks: number; beside: number }
    | undefined
  if (!row) return []
  const before = row.quiet_since
  // While it waits for the person it isn't silent either (RT.CC-11), nor for a command of its own in the background (LW-2).
  const open = stepOpen || row.asks === 1 || row.beside === 1
  if (open ? before === null : before !== null && isRecent(before, at)) return []
  const quietSince = open ? null : at
  sqlite.prepare('UPDATE messages SET quiet_since = ? WHERE id = ?').run(quietSince, row.id)
  return [
    {
      type: 'message.progressed',
      data: { roomId: row.room_id, messageId: row.id, at, quietSince },
    },
  ]
}
/** The computer's clock may have been set back since: that is not recent. */
const isRecent = (before: string, at: string) => {
  const passed = Date.parse(at) - Date.parse(before)
  return passed >= 0 && passed < HEARD_EVERY_MS
}
