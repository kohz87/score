import type { ExchangeAction, ExchangeDecisionRequest } from '@score/contract'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { jobRunInput } from '../../src/domain/exchanges/context.ts'
import { MessageRunSchema } from '../../src/domain/message-runs.ts'
import { exchangeHarness, type Harness } from '../domain/exchange-harness.ts'
import { storeProfile } from './engines-helpers.ts'
import { scoreCanNothing } from './score-can.ts'

scoreCanNothing()

// RT.R2-9: other agents may work in a Score agent's Direct chat (the person writes "@builder …" there), and nothing they or
// the person do hands it work it would have to act on.

const SCORE = 'score-a'
const NO = `${SCORE} can’t be handed work yet.`
let h: Harness

/** The harness's room as the Direct chat of `SCORE`, shared with others as a chat from before could be. */
function open(): Harness {
  const made = exchangeHarness()
  storeProfile(made.db, SCORE, 'score')
  made.db.sqlite
    .prepare("UPDATE rooms SET kind = 'direct', lead_agent_id = ?, members = ? WHERE id = 'team'")
    .run(SCORE, JSON.stringify([SCORE, 'builder', 'reviewer', 'designer']))
  return made
}
beforeEach(() => {
  h = open()
})
afterEach(() => h.close())

const turnsOf = (agentId: string, at = h) =>
  at.db.sqlite
    .prepare('SELECT * FROM message_runs WHERE agent_id = ? ORDER BY rowid')
    .all(agentId)
    .map((row) => MessageRunSchema.parse(row))
const handed = (kind: 'handoff' | 'ask' | 'review', to: string): ExchangeAction =>
  kind === 'ask' ? { action: kind, to, question: 'Which one?' } : { action: kind, to, note: 'Go.' }

test.each(['handoff', 'ask', 'review'] as const)(
  'a %s to a Score agent is refused in its own Direct chat',
  (kind) => {
    h.ask('builder', '@builder build it')
    const turn = h.start('builder')
    expect(h.act(turn, handed(kind, SCORE))).toMatchObject({
      status: 'refused',
      code: 'not_allowed',
      message: NO,
    })
    h.finish(turn, 'Built.')
    expect(h.exchanges()).toEqual([])
    expect(turnsOf(SCORE)).toEqual([])
  },
)

/** builder and reviewer use their turns up without finishing. */
function outOfTurns() {
  h.limits({ exchange: 8 })
  h.ask('builder', 'Build it.')
  h.turn('builder', handed('review', 'reviewer'))
  for (let i = 0; i < 20 && h.pending().length; i++) {
    const next = h.pending()[0]!.agent_id
    h.turn(
      next,
      next === 'reviewer' ? { action: 'send_back', note: 'No.' } : handed('review', 'reviewer'),
    )
  }
  expect(h.exchanges()[0]!.pause?.reason).toBe('exchange_budget')
  return h.exchanges()[0]!
}
const refused = (id: string, decision: ExchangeDecisionRequest, words: string) => {
  const before = h.exchanges()
  expect(() => h.decide(id, decision)).toThrowError(
    expect.objectContaining({ status: 422, code: 'unsupported_agent', message: words }) as Error,
  )
  expect(h.exchanges()).toEqual(before)
  expect(h.pending()).toEqual([])
}

test('a Score agent that leads is not offered as the one who decides, and choosing it anyway is refused', () => {
  const paused = outOfTurns()
  expect(paused.pause!.options).toEqual(['more_turns', 'step_in', 'stop'])
  refused(paused.id, { option: 'lead_decides' }, NO)
})

test('the person can’t give it a failed turn, or an answer nobody can take', () => {
  h.ask('builder', 'Build it.')
  h.turn('builder', handed('ask', 'reviewer'))
  h.finish(h.start('reviewer'), '', 'failed')
  const failed = h.exchanges()[0]!
  expect(failed.pause!.reason).toBe('turn_failed')
  refused(failed.id, { option: 'reassign', to: SCORE }, NO)
  h.decide(failed.id, { option: 'reassign', to: 'designer' })
  const answering = h.start('designer')
  h.db.sqlite.exec("UPDATE agent_lifecycle SET state = 'removed' WHERE agent_id = 'builder'")
  h.finish(answering, 'The first one.')
  const gone = h.exchanges()[0]!
  expect(gone.pause).toMatchObject({ reason: 'asker_gone', options: ['retry', 'stop'] })
  refused(gone.id, { option: 'answer_to_lead' }, NO)
})

test('an exchange whose agent became a Score agent gives it no turn, and the person can still stop it', () => {
  const paused = outOfTurns()
  // Whoever has the next turn, and the reviewer who didn't decide.
  for (const id of ['builder', 'reviewer']) storeProfile(h.db, id, 'score')
  const next = (
    JSON.parse(
      (
        h.db.sqlite.prepare('SELECT held FROM exchanges WHERE id = ?').get(paused.id) as {
          held: string
        }
      ).held,
    ) as { agentId: string }
  ).agentId
  refused(paused.id, { option: 'more_turns', turns: 2 }, `${next} can’t be handed work yet.`)
  refused(paused.id, { option: 'step_in', text: 'Go on.' }, `${next} can’t be handed work yet.`)
  h.db.sqlite
    .prepare(
      "UPDATE exchanges SET state = 'waiting_on_you', pause_reason = 'no_decision', held = NULL WHERE id = ?",
    )
    .run(paused.id)
  refused(paused.id, { option: 'ask_again' }, 'reviewer can’t be handed work yet.')
  refused(paused.id, { option: 'send_back', note: 'Again.' }, 'builder can’t be handed work yet.')
  h.decide(paused.id, { option: 'close' })
  expect(h.exchanges()[0]!.state).toBe('done')
})

const OTHERS = ['builder', 'reviewer', 'designer']
const step = fc.oneof(
  fc.record({ do: fc.constant('ask' as const), who: fc.constantFrom(SCORE, ...OTHERS) }),
  fc.record({
    do: fc.constant('turn' as const),
    kind: fc.constantFrom('handoff' as const, 'ask' as const, 'review' as const),
    to: fc.constantFrom(SCORE, ...OTHERS),
    fails: fc.boolean(),
  }),
  fc.record({ do: fc.constant('decide' as const), at: fc.nat(), to: fc.constantFrom(...OTHERS) }),
)

test('R2-9b: whatever is asked, handed on and decided in its Direct chat, a Score agent only gets the person’s own turns, and the whole text of each names no tool', () => {
  fc.assert(
    fc.property(fc.array(step, { minLength: 1, maxLength: 14 }), (steps) => {
      const at = open()
      try {
        for (const one of steps) {
          if (one.do === 'ask') at.ask(one.who, 'Have a look.')
          else if (one.do === 'turn') {
            const next = at.pending()[0]
            if (!next) continue
            const turn = at.start(next.agent_id)
            // A Score agent has no way to act.
            if (next.agent_id !== SCORE) at.act(turn, handed(one.kind, one.to))
            at.finish(turn, 'Done.', one.fails ? 'failed' : 'completed')
          } else {
            const paused = at.exchanges().find((exchange) => exchange.pause)
            if (!paused) continue
            const options = paused.pause!.options
            const option = options[one.at % options.length]!
            const extra: Record<string, object> = {
              more_turns: { turns: 2 },
              step_in: { text: 'Go on.' },
              send_back: { note: 'Again.' },
              reassign: { to: one.to },
            }
            if (option === 'reassign' && one.to === paused.from) continue
            at.decide(paused.id, { option, ...extra[option] } as ExchangeDecisionRequest)
          }
          expect(at.exchanges().flatMap(({ from, to }) => [from, to])).not.toContain(SCORE)
          for (const turn of turnsOf(SCORE, at)) {
            expect(turn).toMatchObject({ hop: 0, exchange_id: null, from_agent_id: null })
            const input = jobRunInput(at.db.sqlite, turn, { coding: false, actions: false })
            expect(input).not.toMatch(/score_|score-action|SCORE_EXCHANGE|subagent/i)
            expect(input).toContain('The person asked you directly.')
          }
        }
      } finally {
        at.close()
      }
    }),
    { numRuns: 40 },
  )
})
