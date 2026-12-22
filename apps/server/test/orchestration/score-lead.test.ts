import { afterEach, beforeEach, expect, test } from 'vitest'
import type { CheckSpawner } from '../../src/runtimes/check/spawn-check.ts'
import { TurnError } from '../../src/runtimes/score/types.ts'
import { scoreCan } from '../engines/score-can.ts'
import { answersIn, inputOf, reply, type Script } from '../score/team-helpers.ts'
import {
  CODER,
  everyRow,
  isLead,
  LEAD,
  scoreLeadWorld,
  WORKER,
  type ScoreLeadWorld,
} from './score-lead-helpers.ts'

// RT.R3-11: a Score agent leads a job, beside a Codex and a Score worker.

let world: ScoreLeadWorld | undefined
let back: () => void
beforeEach(() => void (back = scoreCan(true)))
afterEach(async () => {
  back()
  await world?.h.close()
  world = undefined
})

const passing: CheckSpawner = () =>
  Promise.resolve({
    stop: () => undefined,
    done: Promise.resolve({
      ...{ exitCode: 0, signal: null, timedOut: false, stopped: false, output: 'all passed' },
    }),
  })
const VOTERS = {
  ...{ agentIds: [WORKER], maxConcurrent: 3, maxSteps: null, scan: false },
  ...{ splitTo: 'lead' as const, autoVote: false, autoVoteK: 3, autoAudit: false },
}

/** Plans, hands out a step to each worker, has a vote, a check, and ends the job. */
const leads: Script = (request, input) => {
  if (!isLead(input)) return reply(/multiple-choice|Options/i.test(input) ? '1' : 'Built it.')
  const answers = answersIn(request)
  if (answers.length > 0) return reply('That is all for this turn.')
  const steps = [...input.matchAll(/^- (s\d+) \[([a-z_]+)/gm)].map((line) => line[2])
  if (steps.length === 0)
    return reply(
      'I plan.',
      ['orch_plan', { entries: ['Draft', 'Build'] }],
      ['orch_assign', { agent: CODER, instruction: 'Draft the notes.' }],
      ['orch_assign', { agent: WORKER, instruction: 'Build the notes.' }],
      ['orch_vote', { question: 'Which one?', options: ['The first', 'The second'], k: 3 }],
    )
  if (steps.some((status) => status !== 'succeeded')) return reply('I wait.')
  if (!input.includes('check_passed')) return reply('I check.', ['orch_check', {}])
  return reply('Done.', ['orch_finish', { outcome: 'success', summary: 'Both are done.' }])
}

test('a Score lead brings a job with a Codex and a Score worker to its end, and no secret of it is stored', async () => {
  world = await scoreLeadWorld({
    script: leads,
    orchestrator: { checks: passing, mcpAvailable: false },
  })
  const { h } = world
  const id = await world.start({
    check: { command: 'pnpm test', workspace: h.workspace, timeoutSec: 60, when: 'finish' },
    helpers: VOTERS,
  })
  await world.until(() => world!.status(id) === 'succeeded', 9000)
  expect(world.status(id)).toBe('succeeded')
  const { stepsList, helpers } = h.orch.snapshot(id).orchestration
  expect(stepsList.filter(({ agentId }) => agentId === CODER).map(({ status }) => status)).toEqual([
    'succeeded',
  ])
  expect(stepsList.every(({ status }) => status === 'succeeded')).toBe(true)
  expect(helpers!.votes).toHaveLength(1)
  expect(world.errors).toEqual([])
  expect(h.errors).toEqual([])

  // R3-11a. Every lead turn had a capability of its own; what is left of it is its hash.
  const secrets = world.capabilities.map(({ capability }) => capability)
  expect(new Set(secrets).size).toBeGreaterThanOrEqual(3)
  const seen = [
    ...everyRow(h).map(({ table, text }) => `${table} ${text}`),
    ...world.requests.map((request) => JSON.stringify(request)),
  ]
  expect(seen.length).toBeGreaterThan(50)
  for (const secret of secrets) expect(seen.filter((text) => text.includes(secret))).toEqual([])
  expect(h.rows('SELECT 1 FROM orc_capabilities').length).toBe(secrets.length)
  expect(seen.filter((text) => /(?:orc|xtc)_[A-Za-z0-9_-]{43}/.test(text))).toEqual([])
  expect(h.rows('SELECT 1 FROM message_runs WHERE xtc_hash IS NOT NULL')).toEqual([])
  // Nor is the lead told of one, or given a field for it.
  for (const request of world.requests) {
    expect(JSON.stringify([request.messages, request.tools])).not.toMatch(/capability/i)
    expect(JSON.stringify(request.tools)).not.toContain('commandId')
  }
}, 60_000)

test('its workers have no tool to lead with, and a call of one is an unknown tool', async () => {
  world = await scoreLeadWorld({
    script: (request, input) =>
      isLead(input)
        ? leads(request, input)
        : answersIn(request).length
          ? reply('It did not work.')
          : reply(
              'I try.',
              ['orch_finish', { outcome: 'success', summary: 'Mine.' }],
              ['orch_start', {}],
            ),
  })
  const { h } = world
  const id = await world.start()
  await world.until(() =>
    world!.requests.some((request) => !isLead(inputOf(request)) && answersIn(request).length > 0),
  )
  const mine = world.requests.filter((request) => !isLead(inputOf(request)))
  expect(mine[0]!.tools.map(({ name }) => name).filter((name) => name.startsWith('orch_'))).toEqual(
    [],
  )
  const answers = answersIn(mine.find((request) => answersIn(request).length > 0)!)
  expect(answers).toHaveLength(2)
  for (const answer of answers) expect(answer).toMatch(/unknown tool|no tool/i)
  await h.orch.stop(id)
})

test('a field for the capability is refused, and a call of a turn that is over has no effect', async () => {
  let tries = 0
  world = await scoreLeadWorld({
    script(request) {
      const answers = answersIn(request)
      if (answers.length === 0 && ++tries === 1)
        return reply('I try.', ['orch_note', { text: 'Mine', capability: `orc_${'a'.repeat(43)}` }])
      return reply('I stop here.')
    },
  })
  const { h, team } = world
  const id = await world.start()
  await world.until(() => world!.requests.some((request) => answersIn(request).length > 0))
  const answered = world.requests.find((request) => answersIn(request).length > 0)!
  expect(answersIn(answered)[0]).toBe('The arguments hold a field that this tool does not have.')
  await world.until(
    () => h.rows("SELECT 1 FROM runs WHERE runtime = 'score' AND ended_at IS NULL").length === 0,
  )
  const { runId, capability } = world.capabilities[0]!
  // The engine has forgotten it, and the executor's own rule refuses it too.
  expect(
    team
      .ownSpecs(h.db.sqlite, { agentId: LEAD, runId })
      .filter(({ name }) => name.startsWith('orch.')),
  ).toEqual([])
  expect(team.ownRight(h.db.sqlite, LEAD, 'orch.note')).toBe('not_allowed')
  const late = await h.orch.handleTool(LEAD, 'orch.note', {
    text: 'Late',
    capability,
    commandId: 'late-1',
  })
  expect(late.kind === 'unauthorized' || late.receipt.status !== 'ok').toBe(true)
  await h.orch.stop(id)
})

test('a Score lead is ready by its provider alone; a Hermes lead is still asked for all four', async () => {
  world = await scoreLeadWorld({
    script: () => reply('Hello.'),
    orchestrator: { mcpAvailable: false },
  })
  const { h } = world
  const overMcp = ['listener', 'lead_mcp_access', 'lead_mcp_token', 'tool_readiness']
  const score = await h.orch.preflight(LEAD, [CODER, WORKER])
  expect(score.checks.filter(({ id }) => overMcp.includes(id))).toEqual([])
  expect(score.checks.find(({ id }) => id === 'lead_ready')).toMatchObject({ status: 'ok' })
  expect(score.ok).toBe(true)
  const hermes = await h.orch.preflight('lead', [CODER, WORKER])
  expect(hermes.checks.map(({ id }) => id).filter((id) => overMcp.includes(id))).toEqual(overMcp)
})

test('a Score lead without a usable key can not start a job', async () => {
  world = await scoreLeadWorld({
    provider: () => {
      throw new TurnError('no_key')
    },
  })
  const { checks, ok } = await world.h.orch.preflight(LEAD, [CODER])
  expect(ok).toBe(false)
  expect(checks.find(({ id }) => id === 'lead_ready')).toEqual({
    ...{ id: 'lead_ready', status: 'fail' },
    message: 'The lead’s provider has no usable key.',
  })
})
