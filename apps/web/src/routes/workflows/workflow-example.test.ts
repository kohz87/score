import { WorkflowDefinitionSchema, type AgentSummary } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { analyzeRecipe, recipeClientProblems } from '../../bold/recipe-model.ts'
import { exampleDraft, firstAgentId } from './workflow-example.ts'
import { shapeIssues } from './workflow-validation.ts'

const team = fc.uniqueArray(
  fc.record({
    id: fc.stringMatching(/^[a-z][a-z0-9-]{0,12}$/),
    runtime: fc.constantFrom(undefined, 'hermes', 'codex', 'claude-code'),
  }),
  { minLength: 1, maxLength: 6, selector: (agent) => agent.id },
) as unknown as fc.Arbitrary<AgentSummary[]>

test('the example can be saved as it stands, for any team', () => {
  fc.assert(
    fc.property(team, (agents) => {
      const draft = exampleDraft(agents)
      expect(WorkflowDefinitionSchema.safeParse(draft).success).toBe(true)
      expect(shapeIssues(draft)).toEqual([])
      const analysis = analyzeRecipe(draft)
      expect(analysis.listable).toBe(true)
      expect(recipeClientProblems(draft, analysis.order)).toEqual([])
      const ids = agents.map((agent) => agent.id)
      for (const node of draft.nodes) if (node.kind === 'agent') expect(ids).toContain(node.agentId)
    }),
  )
})

test('a step is given an agent that needs nothing accepted, when there is one', () => {
  const agents = [{ id: 'coder', runtime: 'codex' }, { id: 'lead' }] as unknown as AgentSummary[]
  expect(firstAgentId(agents)).toBe('lead')
  expect(firstAgentId(agents.slice(0, 1))).toBe('coder')
  expect(firstAgentId([])).toBe('')
})
