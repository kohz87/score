import type { DatabaseSync } from 'node:sqlite'
import type { ExchangeAction } from '@score/contract'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { tellAsker } from './asked-together.ts'
import { release } from './budget.ts'
import { fromPerson } from './decisions.ts'
import { stopExchanges } from './exchange-stops.ts'
import { exchangeRow, jobRow, updateExchange } from './store.ts'
import { leadExtensionMax, raiseTurnLimit } from './turn-limits.ts'

/** The lead's turn on a budget pause ended: extend once (up to `leadExtensionMax`), stop, or back to the person. */
export function leadDecision(
  sqlite: DatabaseSync,
  exchangeId: string,
  lead: string,
  decision: ExchangeAction | undefined,
  now: string,
): DomainEventDraft[] {
  const exchange = exchangeRow(sqlite, exchangeId)
  if (!exchange || exchange.state !== 'paused_budget') return []
  if (decision?.action === 'extend') {
    const job = jobRow(sqlite, exchange.job_id)
    const turns = Math.min(decision.turns, leadExtensionMax(job))
    return [
      ...updateExchange(sqlite, exchangeId, { lead_extended: 1 }, now),
      ...raiseTurnLimit(sqlite, exchange, turns, now),
      ...release(sqlite, exchangeId, now, { check: true }),
    ]
  }
  if (decision?.action === 'stop_exchange')
    return [
      ...stopExchanges(sqlite, [exchangeId], `${lead} stopped it`, now).drafts,
      ...tellAsker(
        sqlite,
        exchangeId,
        fromPerson(sqlite, { id: exchange.job_id, room_id: exchange.room_id }),
        now,
      ),
    ]
  // No decision: the pause goes back to the person, and the lead isn't offered again.
  return updateExchange(sqlite, exchangeId, { decider_turn_id: null, lead_extended: 1 }, now)
}
