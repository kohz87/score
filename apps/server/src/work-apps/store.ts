import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { Sealer } from '../auth/sealing.ts'
import type { ScoreDb } from '../db/index.ts'
import { registerKnownSecret } from '../redact.ts'
import type { LocalProcess } from '../runtimes/score/sandbox/local-ending.ts'
import type { AppSetting } from './types.ts'

// `work_apps` and `work_app_runs`: the only SQL on them (decision 250).

const listOf = <T extends z.ZodType>(one: T) =>
  z
    .string()
    .transform((text): unknown => JSON.parse(text))
    .pipe(z.array(one))
const SettingSchema = z.object({
  ...{ folder: z.string(), command: z.string(), address: z.string() },
  database: z.string().nullable(),
  vals: listOf(z.object({ name: z.string(), sealed: z.string() })),
  prepare: listOf(z.object({ command: z.string(), onlyNew: z.boolean() })),
})
/** By the project's real folder. */
export function appOfFolder(sqlite: DatabaseSync, folder: string): AppSetting | null {
  const row = sqlite
    .prepare(
      'SELECT folder, command, address, vals, database, prepare FROM work_apps WHERE folder = ?',
    )
    .get(folder)
  if (row === undefined) return null
  const { vals: values, ...rest } = SettingSchema.parse(row)
  return { ...rest, values }
}
export function putApp(sqlite: DatabaseSync, app: AppSetting, now: string): void {
  sqlite
    .prepare(
      `INSERT INTO work_apps (folder, command, address, vals, database, prepare, changed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (folder) DO UPDATE SET command = excluded.command, address = excluded.address,
         vals = excluded.vals, database = excluded.database, prepare = excluded.prepare,
         changed_at = excluded.changed_at`,
    )
    .run(
      ...[app.folder, app.command, app.address, JSON.stringify(app.values)],
      ...[app.database, JSON.stringify(app.prepare), now],
    )
}
export const dropApp = (sqlite: DatabaseSync, folder: string): void =>
  void sqlite.prepare('DELETE FROM work_apps WHERE folder = ?').run(folder)

export interface AppSeals {
  seal(folder: string, name: string, value: string): string
  /** The values as they are. Throws when one doesn't open. */
  open(app: Pick<AppSetting, 'folder' | 'values'>): Record<string, string>
}
/** Sealed for their folder and name: a row that was copied elsewhere doesn't open. */
export function appSeals(sealer: () => Sealer): AppSeals {
  const contextOf = (folder: string, name: string) =>
    `work-app:v1:${JSON.stringify([folder, name])}`
  return {
    seal(folder, name, value) {
      registerKnownSecret(value)
      return sealer().seal(value, contextOf(folder, name))
    },
    open({ folder, values }) {
      return Object.fromEntries(
        values.map(({ name, sealed }) => {
          const value = sealer().unseal(sealed, contextOf(folder, name))
          if (value === null) throw new Error('A value of an app does not open')
          registerKnownSecret(value)
          return [name, value]
        }),
      )
    },
  }
}

type RunRow = Omit<LocalProcess, 'processes'> & {
  process: LocalProcess['processes'][number]
  bootId: string
}
const RunSchema = z.object({
  id: z.string(),
  app_id: z.string(),
  pid: z.number().int(),
  process_start: z.string().regex(/^\d+@.+$/),
})
/** `process_start` holds `<start time>@<boot>`, as for connectors that are programs; `runId` is the app's place. */
export function createAppRuns(db: ScoreDb, now: () => number, bootId: () => string | null) {
  return {
    /** Committed, and safe from a power cut, before it returns. */
    made(run: Omit<RunRow, 'bootId'> & { unit: string }): void {
      const boot = bootId()
      if (boot === null) throw new Error('This computer doesn’t say when it was started')
      const { id, runId, process, unit } = run
      const start = `${process.startTime}@${boot}`
      db.durableTx((sqlite) => {
        sqlite
          .prepare('INSERT INTO work_app_runs VALUES (?, ?, ?, ?, ?, ?)')
          .run(id, runId, process.pid, start, unit, new Date(now()).toISOString())
      })
    },
    gone(id: string): void {
      db.tx((sqlite) => {
        sqlite.prepare('DELETE FROM work_app_runs WHERE id = ?').run(id)
      })
    },
    open: (): RunRow[] =>
      db.sqlite
        .prepare('SELECT id, app_id, pid, process_start FROM work_app_runs ORDER BY id')
        .all()
        .map((value) => {
          const { id, app_id: runId, pid, process_start } = RunSchema.parse(value)
          const at = process_start.indexOf('@')
          const process = { pid, startTime: process_start.slice(0, at) }
          return { id, runId, process, bootId: process_start.slice(at + 1) }
        }),
  }
}
