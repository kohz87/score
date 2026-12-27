import { PhoneActSchema, type PhoneAct } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { Phone } from './store.ts'

// What linked phones changed about the agents (decision 235, migration 0161) and in Knowledge (decision 238, migration 0163).
// Settings, Devices shows the newest.

export const ACTS_KEPT = 500
export const ACTS_SHOWN = 20

/** Written in the transaction of the act itself, so neither is ever there alone. */
export function noteAct(
  sqlite: DatabaseSync,
  phone: Pick<Phone, 'id' | 'name'>,
  {
    act,
    agent = null,
    detail = null,
  }: { act: PhoneAct['act']; agent?: { id: string; name: string } | null; detail?: string | null },
  now: string,
): void {
  sqlite
    .prepare(
      `INSERT INTO phone_acts (at, phone_id, phone_name, act, agent_id, agent_name, detail) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(now, phone.id, phone.name, act, agent?.id ?? null, agent?.name ?? null, detail)
  sqlite
    .prepare('DELETE FROM phone_acts WHERE n <= (SELECT max(n) FROM phone_acts) - ?')
    .run(ACTS_KEPT)
}
/** A note is saved after each pause in typing: that is one line, not a hundred. */
const ONE_SAVE_MS = 10 * 60_000
export function noteSave(
  sqlite: DatabaseSync,
  phone: Pick<Phone, 'id' | 'name'>,
  path: string,
  now: string,
): void {
  const newest = sqlite
    .prepare(
      `SELECT at FROM phone_acts WHERE phone_id = ? AND act = 'note_save' AND detail = ? ORDER BY n DESC LIMIT 1`,
    )
    .get(phone.id, path)
  if (newest && Date.parse(now) - Date.parse(String(newest['at'])) < ONE_SAVE_MS) return
  noteAct(sqlite, phone, { act: 'note_save', detail: path }, now)
}
/** The newest first. */
export const actsOf = (sqlite: DatabaseSync): PhoneAct[] =>
  z
    .array(PhoneActSchema)
    .parse(
      sqlite
        .prepare(
          'SELECT at, phone_name AS phone, act, agent_name AS agent, detail FROM phone_acts ORDER BY n DESC LIMIT ?',
        )
        .all(ACTS_SHOWN),
    )
