import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ReadsNext } from './ReadsNext.tsx'
import { agents, makeJob } from './room-test-utils.tsx'

// RT.U3-17: under the person's message, who reads it next.
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const [first, second] = agents
const waits = (...ids: string[]) => [
  makeJob({ id: 'job-1' }),
  makeJob({
    id: 'job-2',
    waitingMessages: ids.map((agentId) => ({ messageId: 'm-1', agentId })),
  }),
]
const line = (jobs: ReturnType<typeof waits>, messageId = 'm-1') => (
  <ReadsNext messageId={messageId} jobs={jobs} agents={agents} />
)
const later = () => act(() => void vi.advanceTimersByTime(800))

test('says who reads a message next while it waits, and goes once it was read', () => {
  const { rerender, container } = render(line(waits(first!.id)))
  // A free agent begins at once: nothing flickers.
  expect(container.textContent).toBe('')
  later()
  expect(screen.getByRole('status').textContent).toMatch(/^\S.* reads this next$/)
  rerender(line(waits(first!.id, second!.id)))
  expect(screen.getByRole('status').textContent).toMatch(/^\S.* and \S.* read this next$/)
  rerender(line(waits()))
  expect(container.textContent).toBe('')
})

test('nothing under another message, for an agent nobody knows, or from an older server', () => {
  const { rerender, container } = render(line(waits(first!.id), 'm-2'))
  later()
  expect(container.textContent).toBe('')
  rerender(line(waits('gone')))
  later()
  expect(container.textContent).toBe('')
  rerender(line([makeJob({ id: 'job-1' })]))
  later()
  expect(container.textContent).toBe('')
})
