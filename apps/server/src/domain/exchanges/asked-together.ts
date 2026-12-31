import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { agentAdmits } from '../agent-lifecycle.ts'
import { quoteAnswer } from './agent-quote.ts'
import { hold, jobLimitFor } from './budget.ts'
import { makeGive } from './give.ts'
import { EXCHANGE_SELECT, exchangeRow } from './row-reads.ts'
import { ExchangeRowSchema, type ExchangeRow } from './row-schemas.ts'
import { updateExchange } from './row-writes.ts'

// Several agents asked in one turn (RT.U3-17). They work at the same time, and the asker gets one turn when each has answered,
// failed or been stopped. One that failed waits for the person as any other does; if it answers later, the asker hears it then.

/** The questions that were asked in the same turn as this one, itself included. */
export const askedTogether = (sqlite: DatabaseSync, exchangeId: string): ExchangeRow[] =>
  z.array(ExchangeRowSchema).parse(
    sqlite
      .prepare(
        `${EXCHANGE_SELECT} WHERE x.kind = 'ask' AND x.opened_by_turn_id =
             (SELECT opened_by_turn_id FROM exchanges WHERE id = ?) ORDER BY x.rowid`,
      )
      .all(exchangeId),
  )

/** No answer can come any more unless the person has it tried again. */
const failed = ({ state, pause_reason }: ExchangeRow) =>
  state === 'waiting_on_you' && (pause_reason === 'turn_failed' || pause_reason === 'unreachable')
/** An answer may be held behind a cap (`waiting_on_you`, `paused_budget`): it was given all the same. */
const ended = (one: ExchangeRow) =>
  one.outcome === 'answered' || one.state === 'done' || one.state === 'stopped' || failed(one)

function resultOf({
  to_agent_id: agent,
  outcome,
  answer,
  state,
  ended_reason,
}: ExchangeRow): string {
  if (outcome === 'answered') return `${agent} answered:\n${quoteAnswer(agent, answer ?? '')}`
  if (state === 'stopped')
    return `${agent} gave no answer: the question was ${ended_reason ?? 'stopped'}.`
  return `${agent} gave no answer: ${ended_reason ?? 'the turn failed'}. The person can have it tried again; you will hear if an answer comes.`
}

/** Gives the asker its turn, once no question of that turn is open. Nothing for a question that was asked alone. */
export function tellAsker(
  sqlite: DatabaseSync,
  exchangeId: string,
  from: { agentId: string | null; messageId: string; chain_id: string; agents: string[] },
  now: string,
): DomainEventDraft[] {
  const asked = askedTogether(sqlite, exchangeId)
  if (asked.length < 2 || !asked.every(ended)) return []
  const news = asked.filter((one) => one.told === 0)
  const first = asked[0]!
  if (!news.length) return []
  const asker = first.from_agent_id
  const drafts: DomainEventDraft[] = []
  const parent = first.parent_id ? exchangeRow(sqlite, first.parent_id) : null
  const words =
    news.length === asked.length
      ? 'What came back from those you asked:'
      : 'More came back from those you asked:'
  const text = [words, ...news.map(resultOf)].join('\n\n')
  // What can't be given now is held on an answer, never in the place of a turn that failed.
  const holdOn = news.findLast((one) => one.state === 'done')?.id
  const give = makeGive(
    sqlite,
    { ...from, room_id: first.room_id, jobId: first.job_id, nonce: `told:${randomUUID()}` },
    drafts,
    now,
  )
  if (!agentAdmits(sqlite, asker)) {
    if (!holdOn) return []
    const held = give.held(asker, text, parent?.id ?? null)
    const why = `${asker} can't take the answers right now`
    drafts.push(...hold(sqlite, holdOn, 'asker_gone', held, now, why))
  } else {
    const waits = parent?.state === 'waiting_on_agent' && parent.to_agent_id === asker
    if (waits) drafts.push(...updateExchange(sqlite, parent.id, { state: 'live' }, now))
    if (parent && ['done', 'stopped'].includes(parent.state)) return []
    // Nothing to hold it on: only failures and stops, which the person sees. No turn past what they allowed.
    if (!parent && !holdOn && jobLimitFor(sqlite, first.job_id)) return []
    give(asker, text, parent?.id ?? null, holdOn)
  }
  for (const one of news) drafts.push(...updateExchange(sqlite, one.id, { told: 1 }, now))
  return drafts
}
