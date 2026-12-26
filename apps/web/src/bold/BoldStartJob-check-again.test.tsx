import { fireEvent, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  acknowledgement,
  beginStartJobTest,
  endStartJobTest,
  open,
  startDialog,
  startJobState as state,
  workflowPreflight,
} from './BoldStartJob-helpers.tsx'

/** How often the checks have been asked for. */
const asked = () =>
  vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/preflight')).length

beforeEach(beginStartJobTest)
afterEach(endStartJobTest)

test.each(['the lead decides', 'a workflow'])(
  'checks whose read was lost can be asked for again, and then the job can start: %s',
  async (how) => {
    const lose = () => {
      state.preflightRefusal = { code: 'internal', message: 'no' }
      state.workflowPreflightNow = null
    }
    const find = () => {
      state.preflightRefusal = null
      state.workflowPreflightNow = workflowPreflight
    }
    lose()
    open(how === 'a workflow' ? '/b?start=job&recipe=wf_release' : '/b?start=job')
    const dialog = await startDialog()
    const start = within(dialog).getByRole('button', { name: 'Start the job' })
    const again = await within(dialog).findByRole('button', { name: 'Check again' })
    if (how === 'a workflow')
      fireEvent.change(await within(dialog).findByLabelText(/^Topic/), { target: { value: '2.4' } })
    else
      fireEvent.change(within(dialog).getByLabelText('What should the team do?'), {
        target: { value: 'Write the release notes' },
      })
    // Still lost: the button stays, and so does the reason.
    const before = asked()
    again.focus()
    fireEvent.click(again)
    await waitFor(() => expect(asked()).toBeGreaterThan(before))
    await waitFor(() => expect(again.textContent).toBe('Check again'))
    expect(document.activeElement).toBe(again)
    expect(within(dialog).getByText('The checks could not be read')).toBeDefined()
    expect(start.hasAttribute('disabled')).toBe(true)
    find()
    fireEvent.click(again)
    await waitFor(() =>
      expect(within(dialog).queryByRole('button', { name: 'Check again' })).toBeNull(),
    )
    const list = within(dialog).getByRole('region', { name: 'Before it starts' })
    await waitFor(() => expect(document.activeElement).toBe(list))
    fireEvent.click(acknowledgement(dialog))
    await waitFor(() => expect(start.hasAttribute('disabled')).toBe(false))
  },
)
