import {
  CodingAtOnceSchema,
  OfferedCodingRuntimeSchema,
  SwitchedCodingRuntimeSchema,
  type SwitchedCodingRuntime,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// The coding programs that a person can turn off (RT.CC-1). They are on until somebody does, like Codex (RT.CC-5, decision
// 204). This file has the only reads and writes of the switches. Another program needs no line here: it only has to stand in
// `SwitchedCodingRuntimeSchema`.

const StoredSchema = z.strictObject({ on: z.boolean(), atOnce: CodingAtOnceSchema })
export type StoredSwitch = z.infer<typeof StoredSchema>
const UNTOUCHED: StoredSwitch = { on: true, atOnce: 1 }
const UNREADABLE: StoredSwitch = { on: false, atOnce: 1 }
const keyOf = (runtime: SwitchedCodingRuntime) => `coding.switch.${runtime}`

const SWITCHED: ReadonlySet<unknown> = new Set(SwitchedCodingRuntimeSchema.options)
const OFFERED: ReadonlySet<unknown> = new Set(OfferedCodingRuntimeSchema.options)
export const isSwitched = (runtime: unknown): runtime is SwitchedCodingRuntime =>
  SWITCHED.has(runtime)

/** On without a row. A row that nobody can read is off: it may have said so. */
export function readSwitch(sqlite: DatabaseSync, runtime: SwitchedCodingRuntime): StoredSwitch {
  const row = sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(keyOf(runtime))
  if (row === undefined) return UNTOUCHED
  try {
    return StoredSchema.parse(JSON.parse(String(row['value'])))
  } catch {
    return UNREADABLE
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

/** Whether Score runs this coding program now. Without a database none of the switched ones. */
export const startsRuntime = (runtime: unknown, sqlite?: DatabaseSync): boolean =>
  OFFERED.has(runtime) ||
  (isSwitched(runtime) && sqlite !== undefined && readSwitch(sqlite, runtime).on)
