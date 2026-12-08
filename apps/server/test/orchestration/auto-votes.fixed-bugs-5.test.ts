// EG.5: 36e09b82 (3.14 review) a vote no voter can answer is skipped, so the step goes ahead (the lead is told how many
// steps went unvoted) instead of waiting forever for a tally that cannot come.
import type { OrchReceipt } from '@score/contract'
import { afterEach, expect, test } from 'vitest'
import { byTurn } from '../../src/hermes/fake/fake-lead.ts'
import { harness, type Harness } from './harness.ts'

let h: Harness
afterEach(async () => {
  await h?.close()
  h = undefined as never
})
const HELPERS = {
  agentIds: ['designer', 'reviewer'],
  maxConcurrent: 3,
  maxSteps: null,
  scan: false,
  splitTo: 'lead' as const,
  autoVote: true,
  autoVoteK: 3,
  autoAudit: false,
}
const steps = (id: string) => h.orch.snapshot(id).orchestration.stepsList

test('with every voter paused, the step starts without a vote and the skip is recorded', async () => {
  const out: OrchReceipt[] = []
  h = await harness({
    reply: () => ({ text: 'The step is done.', tools: [] }),
    lead: {
      script: byTurn({
        1: async (t) =>
          void out.push(
            (await t.call('orch.assign', {
              agent: 'builder',
              instruction: 'build it',
            })) as OrchReceipt,
          ),
      }),
    },
  })
  for (const agent of HELPERS.agentIds)
    h.db.sqlite
      .prepare('INSERT INTO agent_pauses (agent_id, paused_at) VALUES (?, ?)')
      .run(agent, '2026-01-01T00:00:00.000Z')
  const id = await h.create({ gatePolicy: 'none', helpers: HELPERS })
  await h.until(() => steps(id).find((s) => s.id === 's1')?.status === 'succeeded')
  expect(out[0]!.result).not.toHaveProperty('voteId')
  expect(h.orch.snapshot(id).orchestration.helpers!.votes).toEqual([])
  expect(
    h.rows<{ n: number }>(
      "SELECT count(*) AS n FROM orc_history WHERE orchestration_id = ? AND kind = 'auto_vote_skipped'",
      id,
    )[0]!.n,
  ).toBe(1)
})
