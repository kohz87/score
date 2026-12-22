import {
  CodingRuntimeSchema,
  ENGINE_CAPABILITIES,
  EngineSchema,
  type AgentSummary,
} from '@score/contract'
import { expect, test } from 'vitest'
import {
  assertOrchestrationWorkers,
  engineLacks,
} from '../../src/domain/orchestration/supported-agents.ts'
import { validateWorkflowAgents } from '../../src/domain/workflows/agents.ts'
import { scoreCanNothing } from './score-can.ts'

scoreCanNothing()

// RT.R2-9: an agent that comes without its engine is judged by its runtime, never let through.

type Member = Pick<AgentSummary, 'id' | 'runtime' | 'engine'>
const RUNTIMES = [undefined, 'hermes', 'score', ...CodingRuntimeSchema.options] as const
const ENGINES = [undefined, null, ...EngineSchema.options]

test('whatever an agent says or leaves out, it leads and takes steps only when its engine can', () => {
  for (const what of ['lead', 'worker'] as const)
    for (const runtime of RUNTIMES)
      for (const engine of ENGINES) {
        const agent = {
          id: 'a',
          ...(runtime === undefined ? {} : { runtime }),
          ...(engine === undefined ? {} : { engine }),
        } as Member
        const coding = CodingRuntimeSchema.safeParse(runtime).success
        const own = engine ?? (runtime === 'score' ? 'score' : 'hermes')
        expect(engineLacks(agent, what), JSON.stringify(agent)).toBe(
          !coding && !ENGINE_CAPABILITIES[own][what],
        )
      }
})

test('a Score agent without the field is refused as lead, for steps and in a workflow', () => {
  const team: Member[] = [
    { id: 'lead', runtime: 'hermes' },
    { id: 'score-a', runtime: 'score' },
  ]
  expect(() => assertOrchestrationWorkers('score-a', ['lead'], team, undefined)).toThrow(
    'score-a can’t lead a job yet.',
  )
  expect(() => assertOrchestrationWorkers('lead', ['score-a'], team, undefined)).toThrow(
    'score-a can’t take job steps yet.',
  )
  const definition = { nodes: [{ id: 'n', kind: 'agent', agentId: 'score-a' }] }
  expect(
    validateWorkflowAgents(
      definition as unknown as Parameters<typeof validateWorkflowAgents>[0],
      team,
      undefined,
    ),
  ).toMatchObject([{ code: 'coding_agent_unsupported', nodeId: 'n' }])
})
