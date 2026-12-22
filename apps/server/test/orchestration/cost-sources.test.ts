import { CostSourceSchema, RuntimeSchema } from '@score/contract'
import { afterEach, expect, test } from 'vitest'
import {
  acceptedCostSources,
  budgetView,
  costSourceOf,
  unknownCostBlocks,
  unknownCostSources,
} from '../../src/domain/orchestration/budget.ts'
import { AttemptRowSchema, requireOrch } from '../../src/domain/orchestration/store.ts'
import { byTurn } from '../../src/hermes/fake/fake-lead.ts'
import { harness, type Harness } from './harness.ts'

// RT.R2-7: a cost source is the runtime stored on the attempt, and every source the contract knows reaches the views.

let h: Harness
afterEach(async () => {
  await h?.close()
  h = undefined as never
})

/** A run with a lead attempt and a step attempt, both ended. */
async function endedRun(): Promise<string> {
  h = await harness({
    lead: {
      script: byTurn({
        1: async (t) => {
          await t.call('orch.assign', { agent: 'builder', instruction: 'one' })
        },
        2: async (t) => {
          await t.call('orch.finish', { outcome: 'success', summary: 'done' })
        },
      }),
    },
  })
  const id = await h.create({ budgetUsd: 50 })
  await h.until(() => h.orch.summary(id).status === 'succeeded')
  return id
}

test('the lead and every step are booked under the runtime stored on them, over all kinds and runtimes', async () => {
  const id = await endedRun()
  const stored = h.rows<{ kind: string; runtime: string }>(
    'SELECT DISTINCT kind, runtime FROM orc_attempts ORDER BY kind',
  )
  // What Score stores today: a lead is Hermes's, so its source stays what it was.
  expect(stored).toEqual([
    { kind: 'lead', runtime: 'hermes' },
    { kind: 'step', runtime: 'hermes' },
  ])
  const o = requireOrch(h.db.sqlite, id)
  expect(unknownCostSources(h.db.sqlite, o)).toEqual(new Set())
  for (const kind of AttemptRowSchema.shape.kind.options)
    for (const runtime of RuntimeSchema.options) {
      expect(costSourceOf({ runtime })).toBe(runtime)
      h.db.sqlite.exec("UPDATE orc_attempts SET runtime = 'hermes', settled = 1")
      h.db.sqlite
        .prepare(
          `UPDATE orc_attempts SET runtime = ?, settled = 0, state = 'terminated', spend_usd = NULL WHERE kind = ?`,
        )
        .run(runtime, kind)
      expect(unknownCostSources(h.db.sqlite, o), `${kind} ${runtime}`).toEqual(new Set([runtime]))
      const view = budgetView(h.db.sqlite, o)
      expect(view.unknownSpend).toBe(true)
      expect(unknownCostBlocks(h.db.sqlite, o, view)).toBe(true)
      const accepted = { ...o, accepted_unknown_cost: [runtime] }
      expect(unknownCostBlocks(h.db.sqlite, accepted, view)).toBe(false)
    }
})

test('every accepted cost source of the contract is in the view, and a name it doesn’t know is not', async () => {
  for (const source of CostSourceSchema.options)
    expect(acceptedCostSources({ accepted_unknown_cost: [source] })).toEqual([source])
  expect(acceptedCostSources({ accepted_unknown_cost: ['opencode', 'nobody', 'score'] })).toEqual([
    'score',
  ])
  const id = await endedRun()
  h.db.sqlite
    .prepare('UPDATE orchestrations SET accepted_unknown_cost = ? WHERE id = ?')
    .run(JSON.stringify(CostSourceSchema.options), id)
  expect(h.orch.snapshot(id).orchestration.coding?.acceptedUnknownCost).toEqual(
    CostSourceSchema.options,
  )
})
