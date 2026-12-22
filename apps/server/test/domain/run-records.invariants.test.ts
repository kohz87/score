import { CostKindSchema, ProfileNameSchema as ContractName, RuntimeSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { readRun, runSummary } from '../../src/domain/engine/run-records.ts'
import { ProfileNameSchema as HermesName } from '../../src/hermes/live/paths.ts'
import '../db-helpers.ts'
import { migrated, storeRun } from '../engines/engines-helpers.ts'

// Run rows are read with the contract's pattern, Hermes paths are built with the adapter's own: they must agree,
// or a run of a profile Hermes accepts could not be read back.
const id = fc.oneof(
  fc.string(),
  fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,70}$/),
  fc.constantFrom('', 'lead', '-lead', 'Lead', 'a'.repeat(64), 'a'.repeat(65)),
)

test('the run row and the Hermes adapter accept the same agent ids', () => {
  fc.assert(
    fc.property(id, (value) => {
      expect(ContractName.safeParse(value).success).toBe(HermesName.safeParse(value).success)
    }),
    { numRuns: 500 },
  )
})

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
