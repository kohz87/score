import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// What goes to Telegram, in the order it was written down (RT.U5-2 c), and the buttons under it. A message is told once: its
// `origin` names what it tells of.

const Entity = z.object({
  type: z.enum(['pre', 'code']),
  offset: z.number(),
  length: z.number(),
})
const Text = z.object({
  text: z.string(),
  entities: z.array(Entity).optional(),
  buttons: z.array(z.array(z.object({ text: z.string(), data: z.string() }))).optional(),
  replyTo: z.number().optional(),
})
const BodySchema = z.discriminatedUnion('kind', [
  Text.extend({ kind: z.literal('text') }),
  /** A question that waits for the person, until then. */
  Text.extend({ kind: z.literal('card'), until: z.string() }),
  /** Takes the place of what the card `n` says. */
  z.object({ kind: z.literal('edit'), n: z.number(), text: z.string() }),
  z.object({
    kind: z.literal('file'),
    name: z.string(),
    from: z.union([
      z.object({ mediaId: z.string() }),
      z.object({ agentId: z.string(), path: z.string(), folder: z.string().optional() }),
    ]),
  }),
])
export type OutBody = z.infer<typeof BodySchema>
const RowSchema = z
  .object({
    n: z.number(),
    origin: z.string(),
    body: z.string(),
    tries: z.number(),
    tell_id: z.string().nullable(),
    begun_at: z.string().nullable(),
    created_at: z.string(),
  })
  .transform((row) => ({
    ...{ n: row.n, origin: row.origin, tries: row.tries, createdAt: row.created_at },
    /** An agent wrote it to the person: it goes at most once (`tells.ts`). `begun`: Telegram was asked already. */
    ...{ tellId: row.tell_id, begun: row.begun_at !== null },
    body: BodySchema.parse(JSON.parse(row.body)),
  }))
export type OutRow = z.infer<typeof RowSchema>

/** A chat of Score: a room, and in it the job. */
export interface Place {
  roomId: string
  jobId: string | null
}
/** Null: this was told before. `place`: where a reply to it goes. */
export function putOutbox(
  sqlite: DatabaseSync,
  {
    origin,
    body,
    place,
    urgent = false,
    after = null,
    tellId = null,
  }: {
    origin: string
    body: OutBody
    place?: Place | null | undefined
    /** Before all that waits. */
    urgent?: boolean
    /** Of a file: the message it goes after. */
    after?: number | null
    tellId?: string | null
  },
  now: string,
): number | null {
  const row = sqlite
    .prepare(
      `INSERT INTO telegram_outbox (origin, kind, body, room_id, job_id, urgent, after, tell_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (origin) DO NOTHING RETURNING n`,
    )
    .get(
      ...[origin, body.kind, JSON.stringify(body), place?.roomId ?? null, place?.jobId ?? null],
      ...[urgent ? 1 : 0, after, tellId, now],
    )
  return row === undefined ? null : z.object({ n: z.number() }).parse(row).n
}
/** It needs no message, and isn't looked at again. */
export function nothingToTell(sqlite: DatabaseSync, origin: string, now: string): void {
  sqlite
    .prepare(
      `INSERT INTO telegram_outbox (origin, kind, body, state, created_at) VALUES (?, 'text', '{}', 'dropped', ?)
       ON CONFLICT (origin) DO NOTHING`,
    )
    .run(origin, now)
}
/** Words go one after the other. Files go beside them, each after the words it belongs to: a slow one holds up no answer. */
export type Lane = 'words' | 'files'
const NEXT: Record<Lane, string> = {
  words: `SELECT * FROM telegram_outbox WHERE state = 'waiting' AND kind != 'file' ORDER BY urgent DESC, n LIMIT 1`,
  // One that can't be sent lets the others pass.
  files: `SELECT * FROM telegram_outbox f WHERE state = 'waiting' AND kind = 'file'
    AND NOT EXISTS (SELECT 1 FROM telegram_outbox w WHERE w.n = f.after AND w.state = 'waiting') ORDER BY tries, n LIMIT 1`,
}
export function nextOut(sqlite: DatabaseSync, lane: Lane): OutRow | null {
  const row = sqlite.prepare(NEXT[lane]).get()
  return row === undefined ? null : RowSchema.parse(row)
}
/** Its text isn't kept: it stands in Score. */
export const markSent = (sqlite: DatabaseSync, n: number, telegramId: number | null, now: string) =>
  sqlite
    .prepare(
      `UPDATE telegram_outbox SET state = 'sent', body = '{}', telegram_id = ?, sent_at = ? WHERE n = ? AND state = 'waiting'`,
    )
    .run(telegramId, now, n)
export const dropOut = (sqlite: DatabaseSync, n: number) =>
  sqlite
    .prepare(
      "UPDATE telegram_outbox SET state = 'dropped', body = '{}' WHERE n = ? AND state = 'waiting'",
    )
    .run(n)
/** What stands in its place now, while it still waits. */
export function waitingBody(sqlite: DatabaseSync, n: number): OutBody | null {
  const row = sqlite
    .prepare("SELECT * FROM telegram_outbox WHERE n = ? AND state = 'waiting'")
    .get(n)
  return row === undefined ? null : RowSchema.parse(row).body
}
/** Something else takes its place in the line. */
export const changeOut = (sqlite: DatabaseSync, n: number, body: OutBody) =>
  sqlite
    .prepare("UPDATE telegram_outbox SET kind = ?, body = ? WHERE n = ? AND state = 'waiting'")
    .run(body.kind, JSON.stringify(body), n)
export const triedOut = (sqlite: DatabaseSync, n: number) =>
  sqlite.prepare('UPDATE telegram_outbox SET tries = tries + 1 WHERE n = ?').run(n)

/** The number a message of ours has there. */
export function telegramIdOf(sqlite: DatabaseSync, n: number): number | null {
  const row = sqlite.prepare('SELECT telegram_id FROM telegram_outbox WHERE n = ?').get(n)
  return z.object({ telegram_id: z.number().nullable() }).optional().parse(row)?.telegram_id ?? null
}
/** The chat a message there belongs to, of ours or the person's: a reply to it goes there. */
export function placeOfReply(sqlite: DatabaseSync, telegramId: number): Place | null {
  const row = sqlite
    .prepare(
      `SELECT room_id, job_id FROM telegram_outbox WHERE telegram_id = ?1 AND room_id IS NOT NULL
       UNION ALL SELECT room_id, job_id FROM telegram_asked WHERE telegram_id = ?1 LIMIT 1`,
    )
    .get(telegramId)
  const place = z
    .object({ room_id: z.string(), job_id: z.string().nullable() })
    .optional()
    .parse(row)
  return place ? { roomId: place.room_id, jobId: place.job_id } : null
}
/** Whether a message there is one that Score no longer remembers; one that belongs to no chat is still known. */
export const forgot = (sqlite: DatabaseSync, telegramId: number): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM telegram_outbox WHERE telegram_id = ?1 UNION ALL SELECT 1 FROM telegram_asked WHERE telegram_id = ?1 LIMIT 1`,
    )
    .get(telegramId) === undefined

const ButtonSchema = z
  .object({
    id: z.string(),
    user_id: z.number(),
    kind: z.enum(['chat', 'old', 'approval']),
    about: z.string(),
    choice: z.string(),
    digest: z.string().nullable(),
    ends_at: z.string(),
    used_at: z.string().nullable(),
  })
  .transform(({ user_id: userId, ends_at: endsAt, used_at: usedAt, ...row }) => ({
    ...{ ...row, userId, endsAt, usedAt },
  }))
export type StoredButton = z.infer<typeof ButtonSchema>

/** The id is all that Telegram gets of it. */
export function makeButton(
  sqlite: DatabaseSync,
  button: Pick<StoredButton, 'userId' | 'kind' | 'about' | 'choice' | 'endsAt'> & {
    digest?: string
  },
  now: string,
): string {
  const id = randomBytes(16).toString('base64url')
  sqlite
    .prepare(
      `INSERT INTO telegram_buttons (id, user_id, kind, about, choice, digest, created_at, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...[id, button.userId, button.kind, button.about, button.choice, button.digest ?? null],
      ...[now, button.endsAt],
    )
  return id
}
export function buttonOf(sqlite: DatabaseSync, id: string): StoredButton | null {
  const row = sqlite.prepare('SELECT * FROM telegram_buttons WHERE id = ?').get(id)
  return row === undefined ? null : ButtonSchema.parse(row)
}
/** It and the others about the same: one answer counts for all of them. */
export function useButtons(sqlite: DatabaseSync, { kind, about }: StoredButton, now: string): void {
  sqlite
    .prepare(
      'UPDATE telegram_buttons SET used_at = ? WHERE kind = ? AND about = ? AND used_at IS NULL',
    )
    .run(now, kind, about)
}
