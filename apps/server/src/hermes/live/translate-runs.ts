import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { runLifecycle, type RunRow } from '../../domain/engine/run-records.ts'
import { guardedUpsert } from '../../hub/projections.ts'

export function updateRun(
  sqlite: DatabaseSync,
  row: RunRow,
  now: string,
  values: Record<string, SQLInputValue>,
): boolean {
  // Every terminal writer says where its status came from (fix-h item 1); only Hermes' own word is 'runtime'.
  if (
    typeof values.status === 'string' &&
    runLifecycle.isTerminal(values.status as Parameters<typeof runLifecycle.isTerminal>[0])
  )
    values = { terminal_source: 'runtime', ...values }
  return (
    guardedUpsert(sqlite, {
      table: 'runs',
      key: { id: row.id },
      stateColumn: 'status',
      lifecycle: runLifecycle,
      versionColumn: 'version',
      values: {
        profile: row.profile,
        origin: row.origin,
        started_at: row.started_at,
        status: row.status,
        version: row.version + 1,
        updated_at: now,
        ...values,
      },
    }) === 'applied'
  )
}
