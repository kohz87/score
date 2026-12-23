// A run that belongs to no chat: its read-only sheet over the Designer.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { workflowFixtures } from '../../../../e2e/workflow-fixtures.ts'
import { setUpRecipeTests } from './BoldRecipes-helpers.tsx'

const { mount } = setUpRecipeTests()

test('a run that belongs to no chat opens a read-only sheet over the Designer, not a run page', async () => {
  const router = mount('/b/workflows?run=brief-wfrun-1')
  const sheet = await screen.findByRole('dialog', { name: /Run: Release notes: the 2.4 release/ })
  expect(within(sheet).getByText(/This run belongs to no chat/)).toBeTruthy()
  expect(within(sheet).queryByText(/Read-only/)).toBeNull()
  // A stuck chat-less run must still be stoppable: the controls are in the sheet.
  expect(await within(sheet).findByRole('button', { name: 'Pause' })).toBeTruthy()
  expect(within(sheet).getByRole('button', { name: 'Stop' })).toBeTruthy()
  // The same parts as a chat's Graph tab: the graph, the session log and the folded Run details.
  expect(await within(sheet).findByRole('region', { name: 'Session log' })).toBeTruthy()
  expect(within(sheet).getByText('Run details')).toBeTruthy()
  // The old run frame is gone.
  expect(screen.queryByRole('button', { name: 'All runs' })).toBeNull()
  expect(screen.queryByRole('tab', { name: 'Steps' })).toBeNull()
  // The Designer is still there under it; closing returns to it.
  expect(screen.getByRole('navigation', { name: 'Workflows', hidden: true })).toBeTruthy()
  fireEvent.click(within(sheet).getByRole('button', { name: 'Close the run' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(router.state.location.search).toBe('')
})

test('the sheet is a native modal dialog and Escape closes it', async () => {
  const router = mount('/b/workflows?run=brief-wfrun-1')
  const sheet = (await screen.findByRole('dialog', { name: /Run: / })) as HTMLDialogElement
  expect(sheet.tagName).toBe('DIALOG')
  // jsdom has no showModal; the browser's own dialog supplies the focus trap, the inert page and Escape.
  fireEvent(sheet, new Event('close'))
  await waitFor(() => expect(router.state.location.search).toBe(''))
})

test('a recipe run that has agents changed says so above the graph, protected, with the run controls', async () => {
  const fixtures = workflowFixtures as Record<string, unknown>
  const original = fixtures['/api/workflow-runs/wfrun-1'] as {
    run: { agentMap: unknown[] }
  }
  fixtures['/api/workflow-runs/wfrun-1'] = {
    ...original,
    run: {
      ...original.run,
      agentMap: [
        { agentId: 'builder', incarnation: 'new-builder', status: 'changed' },
        { agentId: 'reviewer', incarnation: 'old-reviewer', status: 'removed' },
      ],
    },
  }
  try {
    mount('/b/workflows?run=brief-wfrun-1')
    const sheet = await screen.findByRole('dialog', { name: /Run: / })
    const warning = await within(sheet).findByRole('list', { name: 'Agents that changed' })
    expect(warning.getAttribute('data-protected')).toBe('block')
    expect(warning.textContent).toContain('builder was replaced since this run started')
    expect(warning.textContent).toContain('reviewer was removed since this run started')
    expect(await within(sheet).findByRole('button', { name: 'Pause' })).toBeTruthy()
  } finally {
    fixtures['/api/workflow-runs/wfrun-1'] = original
  }
})

test('a run that is not there says so, and an empty ?run= is just the Designer', async () => {
  mount('/b/workflows?run=brief-gone')
  expect(await screen.findByText('That run isn’t available.')).toBeTruthy()
  cleanup()
  mount('/b/workflows?run=')
  await screen.findByRole('link', { name: /^Release notes/ })
  expect(screen.queryByRole('dialog')).toBeNull()
})
