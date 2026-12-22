import { fireEvent, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  agents,
  beginStartJobTest,
  endStartJobTest,
  fillLeadJob,
  open,
  startDialog,
  startJobState as state,
} from './BoldStartJob-helpers.tsx'
import { DIRECT_CHATS_ONLY, scoreCan } from './engine-can-test-helpers.ts'

// NEW-1: Start a job ticked an agent of an engine with only direct chats, which the server then refused.

scoreCan(DIRECT_CHATS_ONLY)

beforeEach(() => {
  beginStartJobTest()
  // The list the made-up server answers with.
  agents.push({ ...agents[1]!, id: 'helper', name: 'helper', runtime: 'score', engine: 'score' })
})
afterEach(() => {
  agents.pop()
  endStartJobTest()
})

test('Start a job names an agent with only direct chats, never ticks it and never sends it', async () => {
  open('/b?start=job')
  const dialog = await startDialog()
  const chip = await within(dialog).findByRole<HTMLInputElement>('checkbox', { name: /^helper/ })
  expect(chip.closest('label')!.textContent).toBe('helper Direct chats only for now')
  expect([chip.checked, chip.disabled]).toEqual([false, true])
  expect(within(dialog).getByRole<HTMLInputElement>('checkbox', { name: 'builder' }).checked).toBe(
    true,
  )
  // Not an advisor either.
  const advisor = within(dialog).getByRole<HTMLSelectElement>('combobox', { name: 'Advisor' })
  expect([...advisor.options].find((option) => option.value === 'helper')!.disabled).toBe(true)
  fireEvent.click(await fillLeadJob(dialog))
  await waitFor(() => expect(state.orchestrationBodies).toHaveLength(1))
  expect(JSON.stringify(state.orchestrationBodies)).not.toContain('helper')
  expect(state.preflightUrls.join()).not.toContain('helper')
})
