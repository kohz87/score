import { CostKindSchema, RuntimeSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { readRun, runSummary } from '../../src/domain/engine/run-records.ts'
import '../db-helpers.ts'
import { migrated, storeRun } from '../engines/engines-helpers.ts'

test('every runtime and cost kind the contract knows can be read back from runs', () => {
  const db = migrated()
  const { sqlite } = db
  for (const runtime of RuntimeSchema.options)
    for (const kind of [null, ...CostKindSchema.options]) {
      const runId = `${runtime}-${kind}`
      storeRun(db, runId, 'lead', runtime)
      const cost = kind === null || kind === 'unknown' ? null : 0.5
      sqlite
        .prepare('UPDATE runs SET cost_kind = ?, cost_usd = ? WHERE id = ?')
        .run(kind, cost, runId)
      expect(readRun(sqlite, runId)).toMatchObject({ runtime, cost_kind: kind, cost_usd: cost })
      // Hermes runs carry no kind: their cost is always what Hermes reported.
      expect(runSummary(sqlite, runId)).toMatchObject(
        runtime === 'hermes' ? { costUsd: cost } : { runtime, costKind: kind ?? 'unknown' },
      )
    }
})
