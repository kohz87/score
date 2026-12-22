import type { AgentDetail } from '@score/contract'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { readBaseline, readOverrides } from '../../src/domain/team-rules.ts'
import { readFacts } from '../../src/runtimes/score/gate-facts.ts'
import { decide } from '../../src/runtimes/score/tools/gate-rules.ts'
import type { CheckedCall } from '../../src/runtimes/score/tools/types.ts'
import {
  create,
  createCoder,
  scoreAgentsSuite,
  world,
} from '../score-agents/score-agents-helpers.ts'
import { DOCKER } from './gate-helpers.ts'

// The team's rules for agents that Score runs itself: stored first, true at once, and nothing of it asks Hermes.

scoreAgentsSuite()

const DROP = 'SQL DROP'
const at = (id: string, permission: string) =>
  `/api/agents/${id}/permissions/${encodeURIComponent(permission)}`
const permissions = async (id: string) =>
  (await world.request('GET', `/api/agents/${id}`)).json<AgentDetail>().permissions
const gate = (command: string) => {
  const call: CheckedCall = { tool: 'shell', command, timeoutMs: 1000 }
  const { sqlite } = world.env.db
  return decide(
    call,
    DOCKER,
    readFacts(sqlite, call, DOCKER, { agentId: 'writer', sessionId: 's' }, () => null),
  ).do
}
/** Everything that is asked of Hermes about its agents fails, as while it is down. */
function hermesDown(): void {
  const down = () => Promise.reject(new Error('Hermes is down'))
  const names = ['listAgents', 'listAgentDetails', 'readApprovals', 'updateApprovals'] as const
  for (const name of names) vi.spyOn(world.fake, name).mockImplementation(down)
}

test('R3-7c: with Hermes down a Never rule is stored and holds at once', async () => {
  await create('writer')
  await world.request('GET', '/api/agents')
  hermesDown()
  expect(gate('ls -la')).toBe('run')
  const team = { mode: 'smart', goAhead: [DROP], never: ['ls -la*'] }
  const put = await world.request('PUT', '/api/settings/rules', team)
  expect(put.statusCode).toBe(200)
  expect(put.json()).toMatchObject({ mode: 'smart', scoreMode: 'manual' })
  // Nothing claims that Hermes has it.
  const { drift, failed } = put.json<{
    drift: { agentId: string; differs: boolean }[]
    failed: string[]
  }>()
  expect(failed).toContain('builder')
  expect(failed).not.toContain('writer')
  expect(drift.find((one) => one.agentId === 'builder')).toEqual({
    agentId: 'builder',
    differs: true,
  })
  expect(drift.map((one) => one.agentId)).not.toContain('writer')
  expect(gate('ls -la')).toBe('block')
  const own = await world.request('PATCH', at('writer', 'never:cat *'), { level: 'never' })
  expect(own.statusCode).toBe(200)
  expect(gate('cat x')).toBe('block')
  expect((await world.request('POST', '/api/settings/rules/apply/writer')).statusCode).toBe(200)
})

test('a Score agent’s rules: stricter only, taken back, and shown from Score’s own store', async () => {
  await create('writer')
  const team = { mode: 'off', goAhead: [DROP], never: ['git push*'] }
  expect((await world.request('PUT', '/api/settings/rules', team)).json()).toMatchObject({
    scoreMode: 'off',
    failed: [],
  })
  const inherited = (level: string, id: string) => ({ id, level, inherited: true })
  expect(await permissions('writer')).toMatchObject([
    inherited('allowed', DROP),
    inherited('never', 'never:git push*'),
  ])
  world.hermesCalls.length = 0
  const patch = (id: string, level: string) => world.request('PATCH', at('writer', id), { level })
  expect((await patch(DROP, 'allowed')).statusCode).toBe(200)
  expect((await patch(DROP, 'asks')).statusCode).toBe(200)
  for (const [id, level] of [
    [DROP, 'allowed'],
    ['SQL TRUNCATE', 'allowed'],
    ['never:git push*', 'asks'],
  ] as const)
    expect((await patch(id, level)).json()).toMatchObject({ error: { code: 'not_stricter' } })
  expect((await patch('never:rm *', 'never')).json()).toMatchObject({ level: 'never' })
  const back = await world.request('DELETE', at('writer', DROP))
  expect(back.json()).toMatchObject({
    items: [
      inherited('allowed', DROP),
      inherited('never', 'never:git push*'),
      { id: 'never:rm *', inherited: false },
    ],
  })
  expect((await world.request('DELETE', at('writer', 'never:rm *'))).statusCode).toBe(200)
  expect(readOverrides(world.env.db.sqlite, 'writer')).toEqual({
    withoutGoAhead: [],
    extraNever: [],
  })
  expect(world.hermesCalls).toEqual([])
  expect(await permissions('writer')).toHaveLength(2)
})

test('a rule that Hermes refuses is stored, and shows as a difference', async () => {
  vi.spyOn(world.fake, 'updateApprovals').mockRejectedValue(new Error('refused'))
  const patch = await world.request('PATCH', at('builder', 'never:rm *'), { level: 'never' })
  expect(patch.statusCode).toBeGreaterThanOrEqual(400)
  expect(readOverrides(world.env.db.sqlite, 'builder').extraNever).toEqual(['rm *'])
  const { drift } = (await world.request('GET', '/api/settings/rules')).json<{
    drift: { agentId: string; differs: boolean }[]
  }>()
  expect(drift.find((one) => one.agentId === 'builder')).toMatchObject({ differs: true })
})

test('a Codex agent has no such rules: it is refused with a sentence and nothing is stored', async () => {
  await createCoder('coder')
  world.hermesCalls.length = 0
  const patch = await world.request('PATCH', at('coder', 'never:rm *'), { level: 'never' })
  expect(patch.statusCode).toBe(409)
  expect(readOverrides(world.env.db.sqlite, 'coder').extraNever).toEqual([])
  expect(world.hermesCalls).not.toContain('updateApprovals')
  const { drift } = (await world.request('GET', '/api/settings/rules')).json<{
    drift: { agentId: string }[]
  }>()
  expect(drift.map((one) => one.agentId)).not.toContain('coder')
})

test('R3-7c: any order of rule changes, Hermes up or down, gives a Score agent the stored rules', async () => {
  await create('writer')
  const change = fc.record({
    down: fc.boolean(),
    mode: fc.constantFrom('manual', 'smart', 'off'),
    never: fc.subarray(['ls*', 'cat *']),
    goAhead: fc.subarray([DROP, 'recursive delete']),
  })
  await fc.assert(
    fc.asyncProperty(fc.array(change, { minLength: 1, maxLength: 3 }), async (changes) => {
      for (const { down, ...team } of changes) {
        if (down) hermesDown()
        expect((await world.request('PUT', '/api/settings/rules', team)).statusCode).toBe(200)
        vi.restoreAllMocks()
        expect(readBaseline(world.env.db.sqlite)).toEqual(team)
        expect(gate('ls')).toBe(team.never.includes('ls*') ? 'block' : 'run')
        expect(gate('cat x')).toBe(team.never.includes('cat *') ? 'block' : 'run')
        expect(gate('git reset --hard')).toBe(team.mode === 'off' ? 'run' : 'ask')
      }
    }),
    { numRuns: 12 },
  )
})
