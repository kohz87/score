import fc from 'fast-check'
import type { AgentSummary, StreamEvent } from '@score/contract'
import { expect, test } from 'vitest'
import { canTalkTo, onTeam } from '../../bold/bold-agents.ts'
import { agentsQuery } from './queries.ts'

// Fixed-bugs-5: 3.5.0 gate (99e48e67) an updated agent keeps its place in the agent list (the dock and Team stopped
// reshuffling); 3.5.1 (093374f1, fa76ba72) removed agents leave the team and only ready agents are offered a one-to-one.

const STATES = ['setting_up', 'ready', 'deleting', 'needs_attention', 'removed'] as const
const STATUSES = ['idle', 'working', 'waiting'] as const
const IDS = ['lead', 'builder', 'reviewer', 'designer', 'tester', 'writer']

const INCARNATION = '0b6f3c1e-5a52-4f4e-9a49-3b0a6a1f2c11'

const agent = (id: string, status: AgentSummary['status'] = 'idle'): AgentSummary => ({
  id,
  name: id,
  role: '',
  style: { color: '#19C39A', shape: 'triangle' },
  status,
  activity: null,
  model: null,
  served: true,
})
const update = (data: AgentSummary): StreamEvent => ({ type: 'agent.updated', data }) as StreamEvent

test('after any run of agent.updated events nobody changes place, nobody is listed twice and the newest data wins', () => {
  fc.assert(
    fc.property(
      fc.shuffledSubarray(IDS, { minLength: 1 }),
      fc.array(fc.tuple(fc.constantFrom(...IDS), fc.constantFrom(...STATUSES)), { maxLength: 20 }),
      (initial, events) => {
        let data = initial.map((id) => agent(id))
        const order = [...initial]
        const latest = new Map<string, AgentSummary['status']>()
        for (const [id, status] of events) {
          data = agentsQuery.reduce(data, update(agent(id, status)))
          if (!order.includes(id)) order.push(id)
          latest.set(id, status)
        }
        // Existing agents keep their index; new ones were appended in the order they first appeared.
        expect(data.map((item) => item.id)).toEqual(order)
        for (const [id, status] of latest)
          expect(data.find((item) => item.id === id)!.status).toBe(status)
      },
    ),
    { numRuns: 100 },
  )
})

test('a removed agent is off the team and no other state is', () => {
  fc.assert(
    fc.property(fc.option(fc.constantFrom(...STATES), { nil: undefined }), (state) => {
      const lifecycle = state && { state, incarnationId: INCARNATION, operationId: null }
      expect(onTeam({ lifecycle })).toBe(state !== 'removed')
    }),
    { numRuns: 30 },
  )
})

test('only a ready agent (or one without a lifecycle) is offered a one-to-one', () => {
  fc.assert(
    fc.property(fc.option(fc.constantFrom(...STATES), { nil: undefined }), (state) => {
      const lifecycle = state && { state, incarnationId: INCARNATION, operationId: null }
      expect(canTalkTo({ lifecycle })).toBe(state === undefined || state === 'ready')
    }),
    { numRuns: 30 },
  )
})
