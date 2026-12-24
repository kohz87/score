import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { stopReply } from '../../src/domain/exchanges/exchange-stops.ts'
import { exchangeHarness, type Harness, type Running } from './exchange-harness.ts'

// RT.U3-17: an agent asks several others in one turn. They work at the same time; it goes on once, when all have ended.

let h: Harness
beforeEach(() => void (h = exchangeHarness()))
afterEach(() => h.close())

const OTHERS = ['builder', 'reviewer', 'designer'] as const
const ask = (to: string) => ({ action: 'ask' as const, to, question: `What about ${to}?` })
const of = (agentId: string) => h.exchanges().find((one) => one.to === agentId)!
const back = (agentId = 'lead') => h.pending().filter((turn) => turn.agent_id === agentId)
/** The lead asks these in one turn. */
function asks(agents: readonly string[]) {
  h.ask('lead', 'Find out.')
  const lead = h.start('lead')
  for (const to of agents) expect(h.act(lead, ask(to)).status).toBe('staged')
  h.finish(lead, 'I ask them.')
}
/** Stop on the reply; or the person gives up on one that failed. */
type End = 'answers' | 'fails' | 'is stopped' | 'is given up'
const stop = (turn: Running) =>
  h.db.tx((sqlite) =>
    stopReply(sqlite, { roomId: 'team', messageId: `reply:${turn.turnId}` }, h.tick()),
  )
function end(turn: Running, how: End, words = `Says ${turn.agentId}.`) {
  if (how === 'is stopped') stop(turn)
  h.finish(turn, words, how === 'answers' ? 'completed' : how === 'is stopped' ? 'cancelled' : 'failed') // prettier-ignore
  if (how === 'is given up') h.decide(of(turn.agentId).id, { option: 'stop' })
}

test('U3-17b: whoever answers, fails or is stopped in whatever order, the asker gets one turn after the last, with each named; one tried again is heard later', () => {
  const one = fc.record({
    how: fc.constantFrom<End>('answers', 'answers', 'fails', 'is stopped', 'is given up'),
    again: fc.constantFrom<End>('answers', 'fails'),
  })
  fc.assert(
    fc.property(
      fc.shuffledSubarray([...OTHERS], { minLength: 2 }),
      fc.array(one, { minLength: 3, maxLength: 3 }),
      (order, ends) => {
        h.close()
        h = exchangeHarness()
        asks([...order].sort())
        // All are at work at once.
        const turns = order.map((id) => h.start(id))
        for (const [i, turn] of turns.entries()) {
          expect(back()).toEqual([])
          end(
            turn,
            i === turns.length - 1 && ends[i]!.how === 'is given up' ? 'fails' : ends[i]!.how,
          )
        }
        const [told, ...more] = back()
        expect(more).toEqual([])
        for (const [i, id] of order.entries()) {
          const said = told!.input.includes(`Says ${id}.`)
          expect([id, said]).toEqual([id, ends[i]!.how === 'answers'])
          if (!said) expect(told!.input).toContain(`${id} gave no answer`)
        }
        h.finish(h.start('lead'), 'I go on.')

        for (const [i, id] of order.entries()) {
          if (of(id).state !== 'waiting_on_you') continue
          h.decide(of(id).id, { option: 'retry' })
          end(h.start(id), ends[i]!.again, `Later ${id}.`)
          const later = back()
          expect(later).toHaveLength(ends[i]!.again === 'answers' ? 1 : 0)
          if (!later.length) continue
          expect(later[0]!.input).toContain(`Later ${id}.`)
          expect(later[0]!.input).not.toContain('Says ')
          h.finish(h.start('lead'), 'Heard.')
        }
        expect(h.pending()).toEqual([])
      },
    ),
    { numRuns: 60 },
  )
})

test('questions go beside each other, one to each agent; nothing else goes with them, and one can be changed', () => {
  h.ask('lead', 'Find out.')
  const lead = h.start('lead')
  const first = h.act(lead, ask('builder'))
  expect(first).toMatchObject({ status: 'staged' })
  expect(h.act(lead, ask('reviewer'))).toMatchObject({
    status: 'staged',
    message: expect.stringContaining('All answers come to you together.') as string,
  })
  for (const second of [
    ask('builder'),
    { action: 'handoff' as const, to: 'designer', note: 'Go on.' },
    { action: 'review' as const, to: 'designer', note: 'Look.' },
  ])
    expect(h.act(lead, second)).toMatchObject({ status: 'refused', code: 'action_limit' })
  const changed = h.act(lead, { ...ask('designer'), replaces: first.commandId })
  expect(changed.status).toBe('staged')
  h.finish(lead, 'I ask.')
  expect(h.exchanges().map((one) => one.to).sort()).toEqual(['designer', 'reviewer']) // prettier-ignore
})

test('a hand-off stays the only one of its turn', () => {
  h.ask('lead', 'Go.')
  const lead = h.start('lead')
  h.act(lead, { action: 'handoff', to: 'builder', note: 'Build.' })
  for (const second of [ask('reviewer'), { action: 'handoff' as const, to: 'reviewer', note: 'x' }])
    expect(h.act(lead, second)).toMatchObject({ status: 'refused', code: 'action_limit' })
})

test('Stop on the job ends all of them, and nobody goes on', () => {
  asks(OTHERS)
  const turns = OTHERS.map((id) => h.start(id))
  expect(h.stopJob().running.map((run) => run.runId)).toEqual(turns.map((turn) => turn.runId))
  for (const turn of turns) h.finish(turn, 'Too late.')
  expect(h.pending()).toEqual([])
  expect(h.exchanges().map((one) => one.state)).toEqual(['stopped', 'stopped', 'stopped'])
})

test('Stop on one reply leaves the others at work, and the asker hears of all', () => {
  asks(['builder', 'reviewer'])
  const [builder, reviewer] = [h.start('builder'), h.start('reviewer')]
  stop(builder)
  h.finish(builder, 'Half.', 'cancelled')
  expect(back()).toEqual([])
  h.finish(reviewer, 'Says reviewer.')
  expect(back()).toHaveLength(1)
  expect(back()[0]!.input).toMatch(/builder gave no answer[\s\S]*Says reviewer\./)
})

test('a spend cap counts for each of them and for the turn back; raising it sends that turn with every answer', () => {
  asks(['builder', 'reviewer'])
  const cap = (usd: number | null) =>
    h.db.sqlite.prepare('UPDATE jobs SET spend_cap_usd = ? WHERE id = ?').run(usd, h.job())
  h.finish(h.start('builder'), 'Says builder.')
  const reviewer = h.start('reviewer')
  h.db.sqlite.prepare('UPDATE runs SET cost_usd = 5 WHERE id = ?').run(reviewer.runId)
  cap(4)
  h.finish(reviewer, 'Says reviewer.')
  expect(h.pending()).toEqual([])
  const held = h.exchanges().find((one) => one.state === 'paused_budget')!
  expect(held.pause).toMatchObject({ reason: 'spend_cap' })
  h.decide(held.id, { option: 'more_spend', usd: 50 })
  expect(back()).toHaveLength(1)
  expect(back()[0]!.input).toMatch(/Says builder\.[\s\S]*Says reviewer\./)

  h.close()
  h = exchangeHarness()
  h.ask('lead', 'Find out.')
  const lead = h.start('lead')
  for (const to of OTHERS) h.act(lead, ask(to))
  cap(1.2)
  h.finish(lead, 'I ask them.')
  const waits = h.exchanges().filter((one) => one.state === 'paused_budget').length
  expect(h.pending().length + waits).toBe(3)
  expect(waits).toBeGreaterThan(0)
})

test('only failures at a cap give no turn past it', () => {
  asks(['builder', 'reviewer'])
  h.db.sqlite.prepare('UPDATE jobs SET spend_cap_usd = 0.01 WHERE id = ?').run(h.job())
  for (const id of ['builder', 'reviewer']) h.finish(h.start(id), 'Failed', 'failed')
  expect(h.pending()).toEqual([])
})

test('several asked while answering a question oneself: that question stays open until they came back', () => {
  h.ask('lead', 'Go.')
  h.turn('lead', ask('builder'))
  const builder = h.start('builder')
  h.act(builder, ask('reviewer'))
  h.act(builder, ask('designer'))
  h.finish(builder, 'I ask on.')
  expect(of('builder').state).toBe('waiting_on_agent')
  const [reviewer, designer] = [h.start('reviewer'), h.start('designer')]
  h.finish(reviewer, 'Says reviewer.')
  h.finish(designer, 'Failed', 'failed')
  expect(back('builder')).toHaveLength(1)
  expect(of('builder').state).toBe('live')
  h.finish(h.start('builder'), 'Says builder.')
  expect(back()).toHaveLength(1)
  expect(back()[0]!.input).toContain('Says builder.')
})

test('an asker that is gone: the answers wait on one card for the person, all of them', () => {
  asks(['builder', 'reviewer'])
  h.db.sqlite.exec("UPDATE agent_lifecycle SET state = 'removed' WHERE agent_id = 'lead'")
  for (const id of ['builder', 'reviewer']) h.finish(h.start(id), `Says ${id}.`)
  const held = h.exchanges().filter((one) => one.pause?.reason === 'asker_gone')
  expect(held).toHaveLength(1)
  h.db.sqlite.exec("UPDATE agent_lifecycle SET state = 'ready' WHERE agent_id = 'lead'")
  h.decide(held[0]!.id, { option: 'retry' })
  expect(back()[0]!.input).toMatch(/Says builder\.[\s\S]*Says reviewer\./)
})

test('the asker chooses each time: one after the other with what came back, or two at once and then a third', () => {
  h.ask('lead', 'Build and review it.')
  h.turn('lead', ask('builder'))
  expect(h.pending().map((turn) => turn.agent_id)).toEqual(['builder'])
  h.finish(h.start('builder'), 'Says builder.')
  expect(back()[0]!.input).toContain('Says builder.')
  // In order: the next one is asked only now.
  h.turn('lead', ask('reviewer'))
  expect(h.pending().map((turn) => turn.agent_id)).toEqual(['reviewer'])
  h.finish(h.start('reviewer'), 'Says reviewer.')
  h.finish(h.start('lead'), 'Done.')

  // A mix: two at the same time, and the third when both are back.
  asks(['builder', 'designer'])
  const both = [h.start('builder'), h.start('designer')]
  for (const turn of both) h.finish(turn, `Again ${turn.agentId}.`)
  expect(back()[0]!.input).toMatch(/Again builder\.[\s\S]*Again designer\./)
  h.turn('lead', ask('reviewer'))
  expect(h.pending().map((turn) => turn.agent_id)).toEqual(['reviewer'])
})

test('an agent that may ask is told that it chooses, and that the person’s word on it comes first', () => {
  h.ask('lead', 'Go.')
  const { input } = h.start('lead')
  for (const words of [
    'several at once when',
    'one after the other when',
    'If the person said which, do that.',
  ])
    expect(input).toContain(words)
})
