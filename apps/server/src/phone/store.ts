import {
  FIRST_PHONE_SETTINGS,
  PhoneSettingsSchema,
  type Devices,
  type PhoneSettings,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../errors.ts'
import { keyHash } from './keys.ts'
import type { Place } from './places.ts'

// What Score keeps of the door and of the linked phones (decision 232, migration 0160).

const DoorRowSchema = z.object({
  is_on: z.int(),
  port: z.int(),
  outside_host: z.string().nullable(),
  outside_port: z.int().nullable(),
  certificate: z.string().nullable(),
  key_sealed: z.string().nullable(),
  mark: z.string().nullable(),
  put_back: z.int(),
})
export interface DoorRow {
  on: boolean
  port: number
  outside: Devices['door']['outside']
  identity: { certificate: string; keySealed: string } | null
  /** It is shut because this database was put back, copied or moved (`mark.ts`). */
  putBack: boolean
}
export function doorOf(sqlite: DatabaseSync): DoorRow {
  const row = DoorRowSchema.parse(sqlite.prepare('SELECT * FROM phone_door').get())
  const { certificate, key_sealed: keySealed, outside_host: host } = row
  return {
    on: row.is_on === 1,
    port: row.port,
    outside: host === null ? null : { host, port: row.outside_port ?? row.port },
    identity: certificate !== null && keySealed !== null ? { certificate, keySealed } : null,
    putBack: row.put_back === 1,
  }
}
export const setOn = (sqlite: DatabaseSync, on: boolean) =>
  // Opening it is the person's own word: what was put back is settled then.
  sqlite.prepare('UPDATE phone_door SET is_on = ?1, put_back = put_back * (1 - ?1)').run(Number(on))
export const setMark = (sqlite: DatabaseSync, mark: string) =>
  sqlite.prepare('UPDATE phone_door SET mark = ?').run(mark)
/** With another mark than the one outside the home: whoever could come in may have been locked out since. */
export function lockOut(sqlite: DatabaseSync, markOutside: string | null): boolean {
  const { mark } = sqlite.prepare('SELECT mark FROM phone_door').get()!
  const isOpen = doorOf(sqlite).on || phonesOf(sqlite).length > 0
  if (mark === markOutside || !isOpen) return false
  sqlite.exec('UPDATE phone_door SET is_on = 0, put_back = 1')
  sqlite.exec('DELETE FROM phones')
  return true
}
export const setAddress = (
  sqlite: DatabaseSync,
  { port, outside }: Pick<DoorRow, 'port' | 'outside'>,
) =>
  // prettier-ignore
  sqlite
    .prepare('UPDATE phone_door SET port = ?, outside_host = ?, outside_port = ?')
    .run(port, outside?.host ?? null, outside?.port ?? null)
export const setIdentity = (sqlite: DatabaseSync, made: NonNullable<DoorRow['identity']>) =>
  sqlite
    .prepare('UPDATE phone_door SET certificate = ?, key_sealed = ?')
    .run(made.certificate, made.keySealed)
/** Score gets a new key when the door is opened next. No phone knows that one, so all links go too. */
export function forgetIdentity(sqlite: DatabaseSync): void {
  sqlite.exec('UPDATE phone_door SET is_on = 0, certificate = NULL, key_sealed = NULL')
  sqlite.exec('DELETE FROM phones')
}

const PhoneRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  approval_key: z.instanceof(Uint8Array).nullable(),
  linked_at: z.iso.datetime(),
  last_seen_at: z.iso.datetime().nullable(),
  last_place: z.enum(['home', 'outside']).nullable(),
  settings: z.string().transform((text) => PhoneSettingsSchema.parse(JSON.parse(text))),
})
export interface Phone {
  id: string
  name: string
  approvalKey: Uint8Array | null
  linkedAt: string
  lastSeenAt: string | null
  lastPlace: Place | null
  settings: PhoneSettings
}
const COLUMNS = 'id, name, approval_key, linked_at, last_seen_at, last_place, settings'
const phoneFrom = (value: unknown): Phone => {
  const row = PhoneRowSchema.parse(value)
  return {
    ...{ id: row.id, name: row.name, approvalKey: row.approval_key, linkedAt: row.linked_at },
    ...{ lastSeenAt: row.last_seen_at, lastPlace: row.last_place, settings: row.settings },
  }
}
export function phoneOf(sqlite: DatabaseSync, id: string): Phone | null {
  const row = sqlite.prepare(`SELECT ${COLUMNS} FROM phones WHERE id = ?`).get(id)
  return row === undefined ? null : phoneFrom(row)
}
export const phonesOf = (sqlite: DatabaseSync): Phone[] =>
  sqlite.prepare(`SELECT ${COLUMNS} FROM phones ORDER BY linked_at, id`).all().map(phoneFrom)

/** Asked for each connection, so a phone that was removed is a stranger from that moment. */
export function idOfKey(sqlite: DatabaseSync, spki: Uint8Array): string | null {
  const row = sqlite
    .prepare('SELECT id FROM phones WHERE key_hash = ? AND public_key = ?')
    .get(keyHash(spki), spki)
  return row === undefined ? null : String(row['id'])
}

export const PHONES_MAX = 10
export function addPhone(
  sqlite: DatabaseSync,
  phone: { id: string; name: string; key: Uint8Array; approvalKey: Uint8Array | null },
  now: string,
): void {
  const count = sqlite.prepare('SELECT count(*) AS n FROM phones').get()
  if (Number(count!['n']) >= PHONES_MAX)
    throw new HttpError(409, 'conflict', `${PHONES_MAX} phones are linked. Remove one first.`)
  if (idOfKey(sqlite, phone.key) !== null)
    throw new HttpError(409, 'conflict', 'This phone is linked already.')
  sqlite
    .prepare(
      `INSERT INTO phones (id, name, key_hash, public_key, approval_key, linked_at, settings)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...[phone.id, phone.name, keyHash(phone.key)],
      ...[phone.key, phone.approvalKey, now, JSON.stringify(FIRST_PHONE_SETTINGS)],
    )
}
export const removePhone = (sqlite: DatabaseSync, id: string): boolean =>
  Number(sqlite.prepare('DELETE FROM phones WHERE id = ?').run(id).changes) === 1

const SEEN_EVERY_MS = 60_000
/** At most once a minute: every request comes by here. */
export function seen(sqlite: DatabaseSync, id: string, place: Place, now: number): void {
  sqlite
    .prepare(
      `UPDATE phones SET last_seen_at = ?1, last_place = ?2
       WHERE id = ?3 AND (last_seen_at IS NULL OR last_seen_at <= ?4 OR last_place != ?2)`,
    )
    .run(new Date(now).toISOString(), place, id, new Date(now - SEEN_EVERY_MS).toISOString())
}
export const setSettings = (sqlite: DatabaseSync, id: string, settings: PhoneSettings) =>
  sqlite.prepare('UPDATE phones SET settings = ? WHERE id = ?').run(JSON.stringify(settings), id)

/** What was sent under this key; null: nothing yet. Another body under the same key is refused. */
export function sentBefore(
  sqlite: DatabaseSync,
  phoneId: string,
  key: string,
  bodyHash: string,
): string | null {
  const row = sqlite
    .prepare('SELECT body_hash, made FROM phone_sends WHERE phone_id = ? AND key = ?')
    .get(phoneId, key)
  if (row === undefined) return null
  if (row['body_hash'] !== bodyHash)
    throw new HttpError(409, 'key_used', 'This key was already used for something else.')
  return String(row['made'])
}
/** A phone that was off for longer than this has long shown what it couldn't send. */
const SENDS_KEPT_MS = 180 * 24 * 60 * 60_000
export function keepSent(
  sqlite: DatabaseSync,
  sent: { phoneId: string; key: string; bodyHash: string; made: string },
  now: string,
): void {
  const old = new Date(Date.parse(now) - SENDS_KEPT_MS).toISOString()
  sqlite.prepare('DELETE FROM phone_sends WHERE phone_id = ? AND at < ?').run(sent.phoneId, old)
  sqlite
    .prepare('INSERT INTO phone_sends (phone_id, key, body_hash, made, at) VALUES (?, ?, ?, ?, ?)')
    .run(sent.phoneId, sent.key, sent.bodyHash, sent.made, now)
}

/** Where the phone began to write under this key, when that was never said to be done; null: it didn't. */
export function begunBefore(
  sqlite: DatabaseSync,
  { phoneId, key, bodyHash }: { phoneId: string; key: string; bodyHash: string },
): { place: string; at: string } | null {
  const row = sqlite
    .prepare('SELECT body_hash, place, at FROM phone_begun WHERE phone_id = ? AND key = ?')
    .get(phoneId, key)
  if (row === undefined) return null
  if (row['body_hash'] !== bodyHash)
    throw new HttpError(409, 'key_used', 'This key was already used for something else.')
  return { place: String(row['place']), at: String(row['at']) }
}
/** Before the file changes. A phone that was removed begins nothing. */
export function keepBegun(
  sqlite: DatabaseSync,
  begun: { phoneId: string; key: string; bodyHash: string; place: string },
  now: string,
): void {
  if (phoneOf(sqlite, begun.phoneId) === null)
    throw new HttpError(401, 'not_linked', 'This phone isn’t linked.')
  const old = new Date(Date.parse(now) - SENDS_KEPT_MS).toISOString()
  sqlite.prepare('DELETE FROM phone_begun WHERE phone_id = ? AND at < ?').run(begun.phoneId, old)
  sqlite
    .prepare(
      `INSERT INTO phone_begun (phone_id, key, body_hash, place, at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (phone_id, key) DO UPDATE SET place = excluded.place, at = excluded.at`,
    )
    .run(begun.phoneId, begun.key, begun.bodyHash, begun.place, now)
}
export const dropBegun = (sqlite: DatabaseSync, phoneId: string, key: string) =>
  sqlite.prepare('DELETE FROM phone_begun WHERE phone_id = ? AND key = ?').run(phoneId, key)

/** What it stands for wasn't done to its end, so the same press again does it. */
export const dropSent = (sqlite: DatabaseSync, phoneId: string, key: string) =>
  sqlite.prepare('DELETE FROM phone_sends WHERE phone_id = ? AND key = ?').run(phoneId, key)

export const keepFile = (
  sqlite: DatabaseSync,
  { phoneId, mediaId, name }: { phoneId: string; mediaId: string; name: string },
  now: string,
) =>
  sqlite
    .prepare(
      `INSERT INTO phone_files (phone_id, media_id, name, at) VALUES (?, ?, ?, ?)
       ON CONFLICT (phone_id, media_id) DO UPDATE SET name = excluded.name, at = excluded.at`,
    )
    .run(phoneId, mediaId, name, now)
/** The names of the files; one that this phone didn't bring is refused. */
export const broughtFiles = (sqlite: DatabaseSync, phoneId: string, ids: readonly string[]) =>
  ids.map((mediaId) => {
    const row = sqlite
      .prepare('SELECT name FROM phone_files WHERE phone_id = ? AND media_id = ?')
      .get(phoneId, mediaId)
    if (row === undefined) throw new HttpError(400, 'bad_request', 'Couldn’t find that file.')
    return { mediaId, name: String(row['name']) }
  })
