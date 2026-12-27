import fc from 'fast-check'
import { expect, test } from 'vitest'
import '../helpers/fast-check-seed.ts'
import {
  agent,
  decide,
  definition,
  edge,
  end,
  finishedRun,
  gate,
  run,
  start,
  wfHarness,
  type Harness,
} from './wf-harness.ts'

// Any mix of runs that can and can't be read, in any order: the good ones end as they would without the others.

const DAMAGE = {
  definition: "UPDATE wf_runs SET definition = '{}' WHERE orchestration_id = ?",
  inputs: "UPDATE wf_runs SET inputs = '[1]' WHERE orchestration_id = ?",
  plan: "UPDATE orchestrations SET plan = '{}' WHERE id = ?",
  agents: "UPDATE orchestrations SET allowed_agents = '[7]' WHERE id = ?",
}
type Damage = keyof typeof DAMAGE
interface Made {
  gated: boolean
  answer: 'approve' | 'reject'
  damage: Damage | null
}
const made: fc.Arbitrary<Made> = fc.record({
  gated: fc.boolean(),
  answer: fc.constantFrom('approve' as const, 'reject' as const),
  damage: fc.option(fc.constantFrom(...(Object.keys(DAMAGE) as Damage[])), { freq: 2 }),
})

const shape = (gated: boolean) =>
  gated
    ? definition([gate('ok'), agent('build'), end()], [edge('ok', 'build'), edge('build', 'done')])
    : definition(
        [agent('build', { instruction: 'Do [fake:slow]' }), agent('look'), end()],
        [edge('build', 'look'), edge('look', 'done')],
      )

/** How a run ended, without its ids and times. */
const endOf = (h: Harness, id: string) => {
  const { status, graphOutcome, endReason, nodeStates } = run(h, id)
  const nodes = nodeStates.map(({ nodeId, state, output, attemptsUsed }) => ({
    ...{ nodeId, state, output, attemptsUsed },
  }))
  return { status, graphOutcome, endReason, nodes }
}

/** Every run is made, the bad ones are damaged, and the good ones are answered and worked to their end. */
async function world(all: Made[]) {
  const h = await wfHarness()
  try {
    const ids: string[] = []
    for (const one of all) ids.push(await start(h, shape(one.gated)))
    const bad: string[] = []
    for (const [i, { damage }] of all.entries())
      if (damage) {
        h.db.sqlite.prepare(DAMAGE[damage]).run(ids[i]!)
        bad.push(ids[i]!)
      }
    const good = ids.filter((id) => !bad.includes(id))
    await h.settle()
    for (const [i, one] of all.entries())
      if (one.gated && !one.damage) {
        await h.until(() => run(h, ids[i]!).nodeGates.length > 0)
        await decide(h, ids[i]!, 'ok', one.answer)
      }
    await h.until(() => good.every((id) => finishedRun(h, id, 'succeeded', 'stopped', 'failed')))
    await h.settle()
    return {
      ends: good.map((id) => endOf(h, id)),
      bad: bad.map((id) => h.orch.workflowSummary(id)).map((one) => [one.status, one.pauseReason]),
      told: bad.map((id) => h.errors.filter((error) => String(error).includes(id)).length),
      others: h.errors.length - bad.length,
    }
  } finally {
    await h.close()
  }
}

test('the good runs end as they would without the bad ones', { timeout: 120_000 }, async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(made, { minLength: 1, maxLength: 5 }), async (all) => {
      const mixed = await world(all)
      const alone = await world(all.filter((one) => one.damage === null))
      expect(mixed.ends).toEqual(alone.ends)
      expect(mixed.bad).toEqual(mixed.bad.map(() => ['paused', 'unreadable']))
      expect([mixed.told, mixed.others]).toEqual([mixed.bad.map(() => 1), 0])
    }),
    { numRuns: 20 },
  )
})
