import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { OrchestrationSummary, WorkflowRunSummary } from '@score/contract'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { protectedClasses } from '../../themes/protected-surfaces.ts'
import { WorkflowRuns } from './WorkflowRuns.tsx'

// RT.U1-3: the Runs view: rows, the three states, and the Designer / Scheduled / Runs tabs.

type Slot = { data: unknown; status: 'pending' | 'success' | 'error' }
const slots = vi.hoisted(() => ({
  workflows: { data: [], status: 'success' } as Slot,
  leads: { data: [], status: 'success' } as Slot,
}))

vi.mock('../../data/query-client.ts', () => ({
  useStreamQuery: (definition: { key: readonly unknown[] }) =>
    definition.key[0] === 'workflow-runs' ? slots.workflows : slots.leads,
}))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  slots.workflows = { data: [], status: 'success' }
  slots.leads = { data: [], status: 'success' }
})

const started = '2026-12-20T10:00:00.000Z'
const startedText = new Date(started).toLocaleString(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

function run(partial: Record<string, unknown>) {
  return {
    title: 'Title',
    workflowName: 'Morning brief',
    status: 'succeeded',
    briefId: 'brief-1',
    needsYou: [],
    createdAt: started,
    endedAt: '2026-12-20T10:14:00.000Z',
    ...partial,
  } as unknown as WorkflowRunSummary
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <WorkflowRuns />
    </MemoryRouter>,
  )
}

test('a run row shows its workflow, status, start, time and an Open link to the run', () => {
  slots.workflows = { data: [run({ id: 'w1' })], status: 'success' }
  renderAt('/b/workflows/runs')
  const table = screen.getByRole('table')
  const row = within(table).getAllByRole('row')[1]!
  expect(within(row).getByText('Morning brief')).toBeTruthy()
  expect(within(row).getByText('Succeeded')).toBeTruthy()
  expect(within(row).getByText('14m')).toBeTruthy()
  const open = within(row).getByRole('link', { name: `Open Morning brief, ${startedText}` })
  expect(open.getAttribute('href')).toBe('/b?run=brief-1')
})

test('a lead-decides run is listed with its title and the lead list is read too', () => {
  slots.leads = {
    data: [
      {
        id: 'l1',
        title: 'Plan the week',
        status: 'running',
        briefId: 'brief-l',
        needsYou: [],
        createdAt: started,
        endedAt: null,
      } as unknown as OrchestrationSummary,
    ],
    status: 'success',
  }
  renderAt('/b/workflows/runs')
  expect(screen.getByText('Plan the week')).toBeTruthy()
  expect(screen.getByText('Running')).toBeTruthy()
})

test('no runs says where to start one', () => {
  renderAt('/b/workflows/runs')
  expect(screen.getByText('No runs yet. Start one with Run now in Designer.')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Open Designer' }).getAttribute('href')).toBe(
    '/b/workflows',
  )
  expect(screen.queryByRole('table')).toBeNull()
})

test('while the runs load the page says so', () => {
  slots.workflows = { data: undefined, status: 'pending' }
  renderAt('/b/workflows/runs')
  expect(screen.getByRole('status').textContent).toBe('Loading the runs…')
})

test('a failed read says so, and does not show an empty list', () => {
  slots.leads = { data: undefined, status: 'error' }
  renderAt('/b/workflows/runs')
  expect(screen.getByRole('alert').textContent).toBe(
    'Couldn’t load the runs. Try again in a moment.',
  )
})

test('a refetch or a failed refetch keeps the list that is already there', () => {
  for (const status of ['pending', 'error'] as const) {
    slots.workflows = { data: [run({ id: 'w1' })], status }
    slots.leads = { data: [], status }
    renderAt('/b/workflows/runs')
    expect(screen.getByRole('table')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    cleanup()
  }
})

test('a running run’s time moves on while the page is open', () => {
  vi.useFakeTimers({ now: new Date('2026-12-20T10:05:00.000Z') })
  slots.workflows = {
    data: [run({ id: 'w1', status: 'running', endedAt: null })],
    status: 'success',
  }
  renderAt('/b/workflows/runs')
  expect(screen.getByText('5m')).toBeTruthy()
  act(() => vi.advanceTimersByTime(60_000))
  expect(screen.getByText('6m')).toBeTruthy()
})

test('the Needs you chip is a protected surface', () => {
  slots.workflows = {
    data: [
      run({
        id: 'w1',
        status: 'running',
        endedAt: null,
        needsYou: [{ kind: 'gate', gateId: 'g1', gateKind: 'node', nodeId: 'n1' }],
      }),
    ],
    status: 'success',
  }
  renderAt('/b/workflows/runs')
  const chip = screen.getByText('Needs you')
  expect(chip.getAttribute('data-protected')).toBe('inline-block')
  expect(protectedClasses.some((name) => chip.classList.contains(name))).toBe(true)
})

test('the views mark only the current one: Designer also on a workflow address', () => {
  renderAt('/b/workflows/runs')
  expect(screen.getByRole('link', { name: 'Runs' }).getAttribute('aria-current')).toBe('page')
  expect(screen.getByRole('link', { name: 'Designer' }).getAttribute('aria-current')).toBeNull()
  cleanup()
  renderAt('/b/workflows/wf-1a2b3c4d')
  expect(screen.getByRole('link', { name: 'Designer' }).getAttribute('aria-current')).toBe('page')
  expect(screen.getByRole('link', { name: 'Scheduled' }).getAttribute('aria-current')).toBeNull()
})

test('on a phone the first run has no line of its own under the page head’s', () => {
  const css = readFileSync(join(import.meta.dirname, 'workflows-page.css'), 'utf8')
  const row = /\.bold-wfp-table tbody tr:first-child \{([^}]*)\}/.exec(css)![1]!
  expect(row).toContain('border-top: 0')
})
