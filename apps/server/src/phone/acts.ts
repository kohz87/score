import { PhoneActSchema, type PhoneAct } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { Phone } from './store.ts'

// What linked phones changed about the agents (decision 235, migration 0161). Settings, Devices shows the newest.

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
