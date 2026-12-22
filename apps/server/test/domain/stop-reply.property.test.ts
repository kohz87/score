import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { stopReply } from '../../src/domain/exchanges/exchange-stops.ts'
import { onMentions } from '../helpers/on-mentions.ts'
import { AGENTS, exchangeHarness, type Harness, type Running } from './exchange-harness.ts'

// NT-15: Stop on one reply ends the talk, however close the reply is to its end, in both kinds of rooms.

let h: Harness
beforeEach(() => void (h = exchangeHarness()))
afterEach(() => h.close())

const other = (me: string, pick: number) => AGENTS.filter((id) => id !== me)[pick % 3]!
/** A question was put to this agent: it answers, or asks on. With a hand-off beside the answer the talk would fork. */
const asked = (turn: Running) =>
  h.db.sqlite
    .prepare(
      `SELECT 1 FROM message_runs t JOIN exchanges x ON x.id = t.exchange_id
       WHERE t.turn_id = ? AND x.kind = 'ask' AND x.to_agent_id = t.agent_id`,
    )
    .get(turn.turnId) !== undefined
/** The agent hands on: by an action where the room routes by exchanges, by a mention where it doesn't. */
function handOn(turn: Running, pick: number, mentions: boolean) {
  const to = other(turn.agentId, pick)
  if (!mentions && !(asked(turn) && pick % 2 === 0)) {
    const action = (['handoff', 'ask'] as const)[pick % 2]!
    h.act(
      turn,
      action === 'ask' ? { action, to, question: 'Which one?' } : { action, to, note: 'Go on.' },
    )
  }
  h.finish(turn, mentions ? `@${to} go on` : 'Done.')
}
const stop = (turn: Running) =>
  h.db.tx((sqlite) =>
    stopReply(sqlite, { roomId: 'team', messageId: `reply:${turn.turnId}` }, h.tick()),
  )
const first = () => h.start(h.pending()[0]!.agent_id)
/** Exchanges that say an agent is at work. */
const atWork = () => h.exchanges().filter((one) => one.state === 'live')

test('NT-15: whenever Stop comes, nothing is queued afterwards and no exchange waits for nobody', () => {
  fc.assert(
    fc.property(
      fc.boolean(),
      fc.array(fc.nat(100), { maxLength: 5 }),
      fc.constantFrom('writing', 'finished', 'handed on') /* when Stop comes */,
      fc.nat(100),
      (mentions, before, when, late) => {
        h.close()
        h = exchangeHarness()
        if (mentions) onMentions(h.db, 'team')
        h.ask('lead', 'Talk it over.')
        for (const pick of before) handOn(first(), pick, mentions)
        const turn = first()
        if (when === 'writing') {
          expect(stop(turn).running.map((run) => run.runId)).toEqual([turn.runId])
          // Its engine heard it too late: the reply completes as if nobody had pressed.
          handOn(turn, late, mentions)
        } else {
          handOn(turn, late, mentions)
          const next = when === 'handed on' ? first() : null
          const { running } = stop(turn)
          expect(running.map((run) => run.runId)).toEqual(next ? [next.runId] : [])
          if (next) handOn(next, late, mentions)
        }
        expect(h.pending()).toEqual([])
        expect(atWork()).toEqual([])
        if (!mentions) expect(h.jobRow().state).not.toBe('working')
      },
    ),
    { numRuns: 60 },
  )
})

test('a talk that forked: each side has its own Stop, and the job’s Stop ends both', () => {
  h.ask('lead', 'Talk it over.')
  h.turn('lead', { action: 'ask', to: 'builder', question: 'Which one?' })
  const builder = h.turn('builder', { action: 'handoff', to: 'reviewer', note: 'Look.' })
  expect(h.pending().map((turn) => turn.agent_id)).toEqual(['lead', 'reviewer'])
  const lead = h.start('lead')
  stop(lead)
  expect(h.pending().map((turn) => turn.agent_id)).toEqual(['reviewer'])
  // What both sides come from: Stop there ends both.
  stop(builder)
  expect(h.pending()).toEqual([])
})

test('Stop on one of two replies leaves the other one alone', () => {
  h.ask('lead', 'One')
  h.ask('builder', 'Two')
  const [lead, builder] = [h.start('lead'), h.start('builder')]
  stop(lead)
  h.finish(lead, 'Stopped.', 'cancelled')
  h.act(builder, { action: 'handoff', to: 'reviewer', note: 'Look.' })
  h.finish(builder, 'Done.')
  expect(h.pending().map((turn) => turn.agent_id)).toEqual(['reviewer'])
})

test('a reply that is over and set nothing off has nothing to stop', () => {
  h.ask('lead', 'One')
  const turn = h.turn('lead')
  expect(() => stop(turn)).toThrow('isn’t being written right now')
  expect(() => stop({ ...turn, turnId: 'gone' })).toThrow('Couldn’t find that message')
})
