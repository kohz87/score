import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { Job, OrchestrationSummary, WorkflowRunSummary } from '@score/contract'
import { needsSections } from './needs-model.ts'
import { askingRuns } from './needs-runs.ts'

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

const job = (id: string, ref: string, state: Job['state']) =>
  ({ id, state, recipe: { kind: 'workflow', ref } }) as unknown as Job

const ids = ['a', 'b', 'c', 'd']
const runs = fc.uniqueArray(fc.tuple(fc.constantFrom(...ids), fc.boolean()), {
  selector: ([id]) => id,
})
const linked = fc.array(fc.tuple(fc.constantFrom(...ids), fc.constantFrom('working', 'closed')))

test('a run that asks is either on a listed job or in a section of its own, never both and never twice', () => {
  fc.assert(
    fc.property(runs, runs, linked, (leads, flows, refs) => {
      const orchestrations = leads.map(([id, asks]) => run(id, asks))
      const workflows = flows.map(([id, asks]) => run(id, asks))
      const jobs = refs.map(([ref, state], i) => job(`j${i}`, ref, state as Job['state']))
      const { sections, total } = needsSections({
        teamId: 'room',
        roomIds: [],
        approvals: [],
        questions: [],
        tasks: [],
        exchanges: [],
        jobsByRoom: { room: jobs },
        runs: askingRuns(orchestrations, workflows),
        asks: [],
        fenced: false,
      })
      const onJobs = new Set(refs.map(([ref]) => ref))
      // A run in both lists is the workflow run.
      const asks = new Map([
        ...leads.map(([id, value]) => [id, value ? 'run' : null] as const),
        ...flows.map(([id, value]) => [id, value ? 'workflow' : null] as const),
      ])
      const asking = [...asks].filter(([, kind]) => kind !== null)
      const alone = sections.flatMap((s) => (s.run ? [s.run.id] : []))
      expect([...alone].sort()).toEqual(
        asking
          .filter(([id]) => !onJobs.has(id))
          .map(([id]) => id)
          .sort(),
      )
      const keys = sections.flatMap((s) => s.keys)
      expect([...keys].sort()).toEqual(
        asking.map(([id, kind]) => `${kind}:${id}:paused-person`).sort(),
      )
      expect(total).toBe(keys.length)
    }),
    { numRuns: 100 },
  )
})
