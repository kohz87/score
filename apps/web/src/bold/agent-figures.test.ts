import { ENGINE_CAPABILITIES, type Reports, type TaskSummary } from '@score/contract'
import * as fc from 'fast-check'
import { expect, test } from 'vitest'
import { agentFigures } from './agent-figures.ts'

const task = (id: string, assignee: string | null, column = 'todo') =>
  ({ id, assignee, column, updatedAt: '2026-01-01T00:00:00Z' }) as TaskSummary
const row = (agentId: string, finished: number, runs: number) =>
  ({ agentId, finished, runs }) as Reports['byAgent'][number]
const tasks = [task('a', 'builder'), task('b', 'builder', 'done'), task('c', 'lead')]
const builder = { id: 'builder', engine: 'hermes', runtime: 'hermes' } as const

test('open tasks, and what the week’s report says', () => {
  expect(agentFigures(builder, tasks, [row('builder', 3, 9), row('lead', 1, 1)])).toEqual([
    { label: 'open tasks', value: 1 },
    { label: 'done · 7d', value: 3 },
    { label: 'runs · 7d', value: 9 },
  ])
})

test('a figure without data is left out, never 0; a counted 0 is shown', () => {
  expect(agentFigures(builder, undefined, undefined)).toEqual([])
  expect(agentFigures(builder, undefined, [row('lead', 1, 1)])).toEqual([])
  expect(agentFigures(builder, [], undefined)).toEqual([{ label: 'open tasks', value: 0 }])
})

test('an engine that takes no tasks has no task figure', () => {
  const reviewer = { id: 'reviewer', engine: 'codex', runtime: 'codex' } as const
  // Every engine of today takes tasks (RT.U5-6), so one that can't is made up here.
  const codex = ENGINE_CAPABILITIES.codex as { tasks: boolean }
  codex.tasks = false
  try {
    expect(agentFigures(reviewer, tasks, [row('reviewer', 0, 4)])).toEqual([
      { label: 'runs · 7d', value: 4 },
    ])
  } finally {
    codex.tasks = true
  }
})

test('for any lists: a figure is there exactly when it was counted, and is that count', () => {
  const who = fc.constantFrom('builder', 'lead')
  const engine = fc.constantFrom('hermes', 'codex', 'score', null)
  const open = fc.record({ to: who, done: fc.boolean() })
  fc.assert(
    fc.property(
      engine,
      fc.option(fc.array(open, { maxLength: 6 }), { nil: undefined }),
      fc.option(fc.record({ agentId: who, finished: fc.nat(9), runs: fc.nat(9) }), {
        nil: undefined,
      }),
      (engine, list, report) => {
        const shown = Object.fromEntries(
          agentFigures(
            { id: 'builder', engine },
            list?.map(({ to, done }, at) => task(`t${at}`, to, done ? 'done' : 'todo')),
            report && [report as Reports['byAgent'][number]],
          ).map((figure) => [figure.label, figure.value]),
        )
        const takesTasks = engine !== null && ENGINE_CAPABILITIES[engine].tasks
        const mine = report?.agentId === 'builder' ? report : undefined
        expect(shown['open tasks']).toBe(
          takesTasks ? list?.filter(({ to, done }) => to === 'builder' && !done).length : undefined,
        )
        expect(shown['done · 7d']).toBe(takesTasks ? mine?.finished : undefined)
        expect(shown['runs · 7d']).toBe(mine?.runs)
      },
    ),
    { numRuns: 100 },
  )
})
