import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { Job, OrchestrationSummary, WorkflowRunSummary } from '@score/contract'
import { orphanRuns, runNeedsCounter } from './needs-runs.ts'

// Fixtures carry only the fields the rules read.
const run = (id: string, asks: boolean) =>
  ({
    id,
    briefId: `brief-${id}`,
    title: id,
    workflowName: id,
    status: 'paused',
    needsYou: asks ? [{ kind: 'paused', reason: 'person' }] : [],
  }) as unknown as OrchestrationSummary & WorkflowRunSummary

const job = (ref: string, kind: 'orchestration' | 'workflow', state: Job['state']) =>
  ({ state, recipe: { kind, ref } }) as unknown as Job

const ids = ['a', 'b', 'c', 'd']
const runs = fc.uniqueArray(fc.tuple(fc.constantFrom(...ids), fc.boolean()), {
  selector: ([id]) => id,
})
const linked = fc.array(fc.tuple(fc.constantFrom(...ids), fc.constantFrom('working', 'closed')))

test('a run that asks is either on a listed job or a line of its own, never both and never twice', () => {
  fc.assert(
    fc.property(runs, runs, linked, (leads, flows, refs) => {
      const orchestrations = leads.map(([id, asks]) => run(id, asks))
      const workflows = flows.map(([id, asks]) => run(id, asks))
      const jobs = refs.map(([ref, state]) => job(ref, 'workflow', state as Job['state']))
      const lines = orphanRuns(orchestrations, workflows, { room: jobs }).map((line) => line.id)
      const onJobs = new Set(refs.map(([ref]) => ref))
      // A run in both lists is the workflow run.
      const asks = new Map([...leads, ...flows])
      const expected = [...asks].filter(([id, value]) => value && !onJobs.has(id)).map(([id]) => id)
      expect([...lines].sort()).toEqual(expected.sort())
    }),
    { numRuns: 100 },
  )
})

test('a job counts the cards of the run it holds, and nothing without one', () => {
  const count = runNeedsCounter([run('a', true)], [run('b', true)])
  expect(count(job('a', 'orchestration', 'working'))).toBe(1)
  expect(count(job('b', 'workflow', 'working'))).toBe(1)
  expect(count(job('a', 'workflow', 'working'))).toBe(0)
  expect(count({ recipe: null } as unknown as Job)).toBe(0)
})
