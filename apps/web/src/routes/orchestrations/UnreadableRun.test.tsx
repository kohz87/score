import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { pinLabel, pinNotice } from '../../bold/room/RunSafetyPins.tsx'
import { StuckCard, UnreadableCard } from './UnreadableRun.tsx'

afterEach(cleanup)

const mutation = () => ({ mutate: vi.fn(), isPending: false, error: null })
const show = (
  run: Parameters<typeof UnreadableCard>[0]['run'],
  item: Parameters<typeof UnreadableCard>[0]['item'],
) => {
  const actions = {
    ...{ pause: mutation(), resume: mutation(), stop: mutation() },
    ...{ abandon: mutation(), waiver: mutation() },
  }
  render(<UnreadableCard run={run} item={item} actions={actions} />)
  return actions
}

test('a run that can’t be read says why, and can be tried again or stopped from its card', () => {
  const { resume, stop } = show(
    { status: 'paused', pauseReason: 'unreadable', revision: 7 },
    { kind: 'paused', reason: 'unreadable' },
  )
  expect(screen.getByRole('heading').textContent).toBe('Paused: Score can’t read this run')
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(resume.mutate).toHaveBeenCalledWith({ orchestrationRevision: 7 })
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
  fireEvent.click(screen.getByRole('button', { name: 'Stop the run' }))
  expect(stop.mutate).toHaveBeenCalledWith({ orchestrationRevision: 7 })
})

test('while it stops, the person can stop waiting for what may still be running', () => {
  const { abandon } = show(
    { status: 'stopping', pauseReason: null, revision: 8 },
    { kind: 'unknown', attemptId: 'a1' },
  )
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'Stop waiting for this' }))
  expect(abandon.mutate).toHaveBeenCalledWith({
    ...{ attemptIds: ['a1'], orchestrationRevision: 8, acknowledge: true },
  })
})

test('a run stuck on an error says that Score keeps trying, and can be stopped', () => {
  const actions = { pause: mutation(), resume: mutation(), stop: mutation() }
  const run = { status: 'running', pauseReason: null, revision: 9 } as const
  render(<StuckCard run={run} actions={actions} />)
  expect(screen.getByRole('heading').textContent).toBe('Score ran into an error of its own')
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
  fireEvent.click(screen.getByRole('button', { name: 'Stop the run' }))
  expect(actions.stop.mutate).toHaveBeenCalledWith({ orchestrationRevision: 9 })
  const item = { kind: 'stuck', since: '2026-12-27T10:00:00.000Z' } as const
  expect([pinLabel(item), pinNotice(item)]).toEqual(['A run is stuck on an error', false])
})

test('among what waits it is a request with its own name, not a notice', () => {
  const item = { kind: 'paused', reason: 'unreadable' } as const
  expect([pinLabel(item), pinNotice(item)]).toEqual(['A run can’t be read', false])
  expect(pinNotice({ kind: 'paused', reason: 'person' })).toBe(true)
})
