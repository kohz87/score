import type { GoalUse } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { CODING_RUNTIMES_SQL } from '../../../engines/engine-of.ts'
import { getCodingQuota } from '../../../runtimes/coding/store.ts'
import { codingUseOfRuns } from '../../coding-tokens.ts'
import { addPrices, type ApiPriceOf } from '../../prices/api-price.ts'
import { money } from '../../reports-metrics.ts'
import { agentsOf, onTheList } from '../orders.ts'
import { newestOrders } from '../store.ts'

/**
 * What a goal has used so far. Nothing here ever stops it: the person decided that a goal has no cap (decision 241), so they see
 * this instead.
 */
export function goalUse(sqlite: DatabaseSync, goalId: string, priceOf: ApiPriceOf): GoalUse | null {
  const steps = `SELECT m.run_id FROM goal_steps s JOIN message_runs m ON m.turn_id = s.turn_id WHERE s.goal_id = ?`
  const runs = sqlite.prepare(steps).all(goalId).flatMap(({ run_id: id }) => (id === null ? [] : [String(id)])) // prettier-ignore
  const used = [...codingUseOfRuns(sqlite, runs).values()]
  const { agents } = onTheList(newestOrders(sqlite, goalId).orders, agentsOf(sqlite, goalId))
  const limits = agents.flatMap(({ agentId }) => getCodingQuota(sqlite, agentId) ?? [])
  const newest = new Map<string, (typeof limits)[number]>()
  for (const one of limits)
    if ((newest.get(one.runtime)?.seenAt ?? '') < one.seenAt) newest.set(one.runtime, one)
  const spent = sqlite
    .prepare(
      `SELECT sum(cost_usd) AS usd FROM runs
       WHERE id IN (SELECT value FROM json_each(?)) AND (runtime IS NULL OR runtime NOT IN ${CODING_RUNTIMES_SQL})`,
    )
    .get(JSON.stringify(runs))?.['usd']
  const spentUsd = typeof spent === 'number' ? money(spent) : null
  if (used.length === 0 && spentUsd === null) return null
  const { usd, atMost } = addPrices(
    used.flatMap(({ runtime, use }) => use.map((one) => priceOf(one, runtime, one.model))),
  )
  return {
    tokens: used.flatMap(({ use }) => use).reduce((sum, { input, output }) => sum + input + output, 0), // prettier-ignore
    price: { usd: money(usd), ...(atMost ? { atMost: true as const } : {}) },
    ...{ spentUsd, limits: [...newest.values()] },
  }
}
