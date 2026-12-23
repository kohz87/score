import {
  CodingAtOnceSchema,
  OfferedCodingRuntimeSchema,
  SwitchedCodingRuntimeSchema,
  type SwitchedCodingRuntime,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// The coding programs that only a person's switch lets Score start (RT.CC-1, decision 200). This file has the only reads and
// writes of the switches. A second program needs no line here: it only has to stand in `SwitchedCodingRuntimeSchema`.

const StoredSchema = z.strictObject({ on: z.boolean(), atOnce: CodingAtOnceSchema })
export type StoredSwitch = z.infer<typeof StoredSchema>
const OFF: StoredSwitch = { on: false, atOnce: 1 }
const keyOf = (runtime: SwitchedCodingRuntime) => `coding.switch.${runtime}`

const SWITCHED: ReadonlySet<unknown> = new Set(SwitchedCodingRuntimeSchema.options)
const OFFERED: ReadonlySet<unknown> = new Set(OfferedCodingRuntimeSchema.options)
export const isSwitched = (runtime: unknown): runtime is SwitchedCodingRuntime =>
  SWITCHED.has(runtime)

/** No row, or one that nobody can read, is off. */
export function readSwitch(sqlite: DatabaseSync, runtime: SwitchedCodingRuntime): StoredSwitch {
  const row = sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(keyOf(runtime))
  try {
    return StoredSchema.parse(JSON.parse(String(row?.['value'])))
  } catch {
    return OFF
  }
}

export function writeSwitch(
  sqlite: DatabaseSync,
  runtime: SwitchedCodingRuntime,
  change: { on?: boolean | undefined; atOnce?: number | undefined },
): StoredSwitch {
  const before = readSwitch(sqlite, runtime)
  const next = StoredSchema.parse({
    on: change.on ?? before.on,
    atOnce: change.atOnce ?? before.atOnce,
  })
  sqlite
    .prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    )
    .run(keyOf(runtime), JSON.stringify(next))
  return next
}

/** Whether Score runs this coding program now. Without a database no switch can be on. */
export const startsRuntime = (runtime: unknown, sqlite?: DatabaseSync): boolean =>
  OFFERED.has(runtime) ||
  (isSwitched(runtime) && sqlite !== undefined && readSwitch(sqlite, runtime).on)
