import type { OrchestrationSummary, WorkflowRunSummary } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { runRows, took } from './runs-model.ts'

// RT.U1-3: the Runs rows and the "Took" time.

function workflowRun(
  partial: Partial<WorkflowRunSummary> & Pick<WorkflowRunSummary, 'id'>,
): WorkflowRunSummary {
  return {
    title: 'Title',
    workflowName: 'Morning brief',
    status: 'succeeded',
    briefId: `brief-${partial.id}`,
    needsYou: [],
    createdAt: '2026-12-20T10:00:00.000Z',
    endedAt: '2026-12-20T10:14:00.000Z',
    ...partial,
  } as WorkflowRunSummary
}

function lead(
  partial: Partial<OrchestrationSummary> & Pick<OrchestrationSummary, 'id'>,
): OrchestrationSummary {
  return {
    title: 'Lead run',
    status: 'running',
    briefId: `brief-${partial.id}`,
    needsYou: [],
    createdAt: '2026-12-21T09:00:00.000Z',
    endedAt: null,
    ...partial,
  } as OrchestrationSummary
}

test('rows are newest first, with ties by id, and name a workflow run by its workflow', () => {
  const rows = runRows(
    [
      workflowRun({ id: 'b', createdAt: '2026-12-20T10:00:00.000Z' }),
      workflowRun({ id: 'a', createdAt: '2026-12-20T10:00:00.000Z' }),
    ],
    [lead({ id: 'c', title: 'Plan the week' })],
  )
  expect(rows.map((row) => row.id)).toEqual(['c', 'a', 'b'])
  expect(rows[0]).toMatchObject({ name: 'Plan the week', status: 'Running', tone: 'quiet' })
  expect(rows[1]).toMatchObject({ name: 'Morning brief', status: 'Succeeded', tone: 'ok' })
})

test('an id in both lists is shown once, as the workflow run', () => {
  const rows = runRows(
    [workflowRun({ id: 'x', status: 'failed' })],
    [lead({ id: 'x', title: 'Lead' })],
  )
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ name: 'Morning brief', status: 'Failed', tone: 'bad' })
})

test('a run that can’t be read is named so among the others', () => {
  const needsYou = [{ kind: 'paused', reason: 'unreadable' }] as WorkflowRunSummary['needsYou']
  const paused = { status: 'paused', pauseReason: 'unreadable', needsYou } as const
  const since = '2026-10-05T09:00:00.000Z'
  const waits = [{ kind: 'stuck', since }] as WorkflowRunSummary['needsYou']
  const stuck = { status: 'running', stuckSince: since, needsYou: waits } as const
  const runs = [workflowRun({ id: 'x', ...paused }), workflowRun({ id: 'y' })]
  const rows = runRows([...runs, workflowRun({ id: 'z', ...stuck })], [])
  expect(rows.map((row) => [row.id, row.status, row.tone])).toEqual([
    ['x', 'Can’t be read', 'wait'],
    ['y', 'Succeeded', 'ok'],
    ['z', 'Stuck on an error, tried again', 'wait'],
  ])
})

test('a run that needs you reads as waiting, and links to its run', () => {
  const [row] = runRows(
    [
      workflowRun({
        id: 'w',
        status: 'running',
        endedAt: null,
        needsYou: [{ kind: 'gate', gateId: 'g1', gateKind: 'node', nodeId: 'n1' }],
      }),
    ],
    [],
  )
  expect(row).toMatchObject({ status: 'Needs you', tone: 'wait', to: '/b?run=brief-w' })
})

test('an ended run shows how it ended, though the server still lists a retry it would refuse', () => {
  const retry = [{ kind: 'retry' as const, nodeId: 'n1', attemptsLeft: 2 }]
  const rows = runRows(
    [
      workflowRun({ id: 'a', status: 'stopped', needsYou: retry }),
      workflowRun({ id: 'b', status: 'failed', needsYou: retry }),
      workflowRun({ id: 'c', status: 'succeeded', needsYou: retry }),
    ],
    [],
  )
  expect(rows.map((row) => [row.status, row.tone])).toEqual([
    ['Stopped', 'quiet'],
    ['Failed', 'bad'],
    ['Succeeded', 'ok'],
  ])
})

test('an ended run whose work is still winding down needs you', () => {
  const [row] = runRows(
    [
      workflowRun({
        id: 'u',
        status: 'stopped',
        needsYou: [{ kind: 'unknown', attemptId: 't1', nodeId: 'n1' }],
      }),
    ],
    [],
  )
  expect(row).toMatchObject({ status: 'Needs you', tone: 'wait' })
})

test('took counts up to now while a run has no end, and reads the common units', () => {
  const now = new Date('2026-12-22T12:00:00.000Z')
  expect(took('2026-12-22T11:46:00.000Z', null, now)).toBe('14m')
  expect(took('2026-12-22T10:55:00.000Z', null, now)).toBe('1h 05m')
  expect(took('2026-12-22T11:59:20.000Z', '2026-12-22T11:59:00.000Z', now)).toBe('0s')
  expect(took('2026-12-22T11:59:00.000Z', '2026-12-22T11:59:40.000Z', now)).toBe('40s')
  expect(took('not a date', null, now)).toBe('')
  expect(took('2026-12-22T11:00:00.000Z', null, new Date(Number.NaN))).toBe('')
})

test('took is never negative and never NaN, for any two dates', () => {
  const date = fc.date({ noInvalidDate: true })
  fc.assert(
    fc.property(date, fc.option(date, { nil: null }), date, (start, end, now) => {
      const text = took(start.toISOString(), end?.toISOString() ?? null, now)
      expect(text).toMatch(/^(\d+s|\d+m|\d+h \d{2}m)$/)
    }),
    { numRuns: 300 },
  )
})
