import type { ExchangeDecisionRequest } from '@score/contract'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { setJobSubagents } from '../../src/domain/exchanges/job-limits.ts'
import { jobFromRow, jobRow } from '../../src/domain/exchanges/store.ts'
import { createJob } from '../../src/domain/exchanges/job-store.ts'
import { addSubagentUse, changeJobSubagents } from '../../src/domain/subagents.ts'
import { exchangeHarness, type Harness } from './exchange-harness.ts'

// Review of RT.R2, findings 7 and 9: which choices ask the person's caps first, and which totals pause a talk at all.

let h: Harness
beforeEach(() => {
  h = exchangeHarness()
})
afterEach(() => h.close())

type Choice = 'retry' | 'reassign' | 'answer_to_lead'
/** An exchange that waits for the person with a turn in hand, and the choice that sends it on. */
function waiting(choice: Choice): { id: string; decision: ExchangeDecisionRequest; to: string } {
  h.ask('builder', 'Build it.')
  if (choice === 'answer_to_lead') {
    h.turn('builder', { action: 'ask', to: 'designer', question: 'Colour?' })
    h.db.sqlite
      .prepare("UPDATE agent_lifecycle SET state = 'deleting' WHERE agent_id = 'builder'")
      .run()
    h.turn('designer', undefined, 'Coral.')
    return { id: h.exchanges()[0]!.id, decision: { option: 'answer_to_lead' }, to: 'lead' }
  }
  h.turn('builder', { action: 'handoff', to: 'designer', note: 'Draw it.' })
  h.finish(h.start('designer'), 'Failed', 'failed')
  const { id } = h.exchanges()[0]!
  return choice === 'retry'
    ? { id, decision: { option: 'retry' }, to: 'designer' }
    : { id, decision: { option: 'reassign', to: 'reviewer' }, to: 'reviewer' }
}
const money = (cap: number | null, spent: number) => {
  h.db.sqlite.prepare('UPDATE jobs SET spend_cap_usd = ? WHERE id = ?').run(cap, h.job())
  h.db.sqlite
    .prepare('UPDATE runs SET cost_usd = ? WHERE id = (SELECT min(id) FROM runs)')
    .run(spent)
}

test('retry, reassign and answer to lead start no turn past the spend cap; raising it sends the same turn on', () => {
  fc.assert(
    fc.property(
      fc.constantFrom<Choice>('retry', 'reassign', 'answer_to_lead'),
      fc.option(fc.integer({ min: 1, max: 20 }), { nil: null }),
      fc.integer({ min: 0, max: 40 }),
      (choice, cap, spent) => {
        h.close()
        h = exchangeHarness()
        const { id, decision, to } = waiting(choice)
        money(cap, spent)
        // Whole dollars, and one turn is reserved at less than one: at the cap is over it.
        const over = cap !== null && spent >= cap
        h.decide(id, decision)
        const ended =
          choice === 'answer_to_lead' ? { state: 'done', outcome: 'answered' } : { state: 'live' }
        const sent = [{ agent_id: to, exchange_id: choice === 'answer_to_lead' ? null : id }]
        if (over) {
          expect(h.pending()).toEqual([])
          expect(h.exchanges()[0]).toMatchObject({
            state: 'paused_budget',
            pause: { reason: 'spend_cap', options: ['more_spend', 'step_in', 'stop'] },
          })
          expect(h.jobView().needsYou).toBe(true)
          h.decide(id, { option: 'more_spend', usd: 50 })
        }
        expect(h.pending()).toMatchObject(sent)
        if (choice === 'answer_to_lead') expect(h.pending()[0]!.input).toContain('> Coral.')
        expect(h.exchanges()[0]).toMatchObject({ ...ended, pause: null })
      },
    ),
    { numRuns: 60 },
  )
})

test('an answer whose lead is away too waits with its card, and still ends the exchange once it is sent', () => {
  const { id, decision } = waiting('answer_to_lead')
  const lead = (state: string) =>
    h.db.sqlite.prepare("UPDATE agent_lifecycle SET state = ? WHERE agent_id = 'lead'").run(state)
  lead('deleting')
  h.decide(id, decision)
  expect(h.exchanges()[0]).toMatchObject({
    state: 'waiting_on_you',
    pause: { reason: 'unreachable' },
  })
  lead('ready')
  h.decide(id, { option: 'retry' })
  expect(h.pending()).toMatchObject([{ agent_id: 'lead', exchange_id: null }])
  expect(h.exchanges()[0]).toMatchObject({ state: 'done', outcome: 'answered' })
})

test('helpers pause a talk only at a total a person set, 20 too; without one never, and taken off it goes on', () => {
  const number = fc.oneof(fc.constant(20), fc.integer({ min: 1, max: 60 }))
  // undefined: nobody touched it. null: a person chose no limit.
  const total = fc.option(fc.option(number, { nil: null }), { nil: undefined })
  fc.assert(
    fc.property(total, total, fc.integer({ min: 0, max: 80 }), (atStart, later, used) => {
      h.close()
      h = exchangeHarness()
      const { sqlite } = h.db
      h.ask('builder', 'Build it.')
      sqlite.prepare("UPDATE rooms SET role = 'team' WHERE id = 'team'").run()
      const made = createJob(sqlite, 'team', 'Named', h.tick(), {
        subagents: { enabled: true, ...(atStart === undefined ? {} : { maxTotal: atStart }) },
      })
      sqlite.prepare('UPDATE message_runs SET job_id = ?').run(made.job.id)
      sqlite.prepare('UPDATE messages SET job_id = ?').run(made.job.id)
      if (later !== undefined) changeJobSubagents(sqlite, made.job.id, { maxTotal: later })
      for (let n = 0; n < used; n++) addSubagentUse(sqlite, made.job.id)
      h.turn('builder', { action: 'handoff', to: 'designer', note: 'Draw it.' })
      const chosen = (later === undefined ? atStart : later) ?? null
      expect(jobFromRow(sqlite, jobRow(sqlite, made.job.id)!).subagents).toMatchObject({
        maxTotal: chosen,
        used,
      })
      const pauses = chosen !== null && used >= chosen
      expect(h.pending()).toHaveLength(pauses ? 0 : 1)
      expect(
        sqlite.prepare("SELECT 1 FROM exchanges WHERE pause_reason = 'subagent_total'").all(),
      ).toHaveLength(pauses ? 1 : 0)
      if (!pauses) return
      // Raised but still reached, it waits on; taken off, the same turn goes on.
      setJobSubagents(sqlite, made.job.id, { maxTotal: used }, h.tick())
      expect(h.pending()).toHaveLength(0)
      setJobSubagents(sqlite, made.job.id, { maxTotal: null }, h.tick())
      expect(h.pending()).toMatchObject([{ agent_id: 'designer' }])
    }),
    { numRuns: 60 },
  )
})
