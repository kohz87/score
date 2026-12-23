import type { DatabaseSync } from 'node:sqlite'
import type { AppDetail } from '@score/contract'
import { z } from 'zod'

const Row = z.object({
  ...{ tokens: z.number(), cost: z.number().nullable(), calls: z.number(), unknown: z.number() },
})

/**
 * What an app asked of models on a day. A call that isn't over, or whose use nobody knows, counts as all it could have used.
 * One cost that isn't known makes the sum unknown.
 */
export function usedOn(sqlite: DatabaseSync, appId: string, day: string): AppDetail['today'] {
  return Row.parse(
    sqlite
      .prepare(
        `SELECT coalesce(sum(tokens), 0) AS tokens, count(*) AS calls, coalesce(sum(status = 'unknown'), 0) AS unknown,
           CASE WHEN count(*) = count(cost) THEN total(cost) END AS cost
         FROM (SELECT status,
             CASE WHEN status IN ('reserved', 'unknown') THEN reserved_tokens ELSE coalesce(tokens, 0) END AS tokens,
             CASE WHEN status IN ('reserved', 'unknown') THEN reserved_usd
               WHEN status = 'failed' AND coalesce(tokens, 0) = 0 THEN coalesce(cost_usd, 0) ELSE cost_usd END AS cost
           FROM app_calls WHERE app_id = ? AND day = ?)`,
      )
      .get(appId, day),
  )
}
