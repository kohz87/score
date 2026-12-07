import { QueryClient } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ApiError } from '../../data/api.ts'
import { makeJob } from './room-test-utils.tsx'
import {
  beginJobUndo,
  dismissJobUndo,
  resetJobUndo,
  undoJobDelete,
  useJobUndo,
} from './job-undo.ts'

// 11.12b fixes (31ce5c97, b93c6a86): Undo survives and a restore in flight leaves a newer delete's Undo alone.
const api = vi.hoisted(() => ({ apiFetch: vi.fn() }))
vi.mock('../../data/api.ts', async (original) => ({
  ...(await original<typeof import('../../data/api.ts')>()),
  apiFetch: api.apiFetch,
}))

let client: QueryClient
beforeEach(() => {
  vi.useFakeTimers()
  api.apiFetch.mockReset()
  client = new QueryClient()
})
afterEach(() => {
  resetJobUndo()
  vi.useRealTimers()
})

const undo = () => renderHook(() => useJobUndo()).result
const restored = (id: string) => makeJob({ id, title: `Title ${id}` })

test('a restore that finishes after a newer delete leaves the newer Undo alone (success and failure)', async () => {
  for (const outcome of ['ok', 'fail'] as const) {
    resetJobUndo()
    let settle!: (value: unknown) => void
    let reject!: (reason: unknown) => void
    api.apiFetch.mockReset().mockReturnValueOnce(
      new Promise((resolve, fail) => {
        settle = resolve
        reject = fail
      }),
    )
    const state = undo()
    act(() => beginJobUndo(client, restored('job-a')))
    let pending!: Promise<void>
    act(() => {
      pending = undoJobDelete()
    })
    expect(state.current.restoring).toBe(true)
    act(() => beginJobUndo(client, restored('job-b')))
    await act(async () => {
      if (outcome === 'ok') settle(restored('job-a'))
      else reject(new ApiError(409, 'conflict', 'nope'))
      await pending
    })
    expect(state.current.job?.id, outcome).toBe('job-b')
    expect(state.current.notice, outcome).toBeNull()
    expect(state.current.error, outcome).toBeNull()
  }
})

test('a finished restore says so, then clears the notice; a failure names the reason', async () => {
  const state = undo()
  api.apiFetch.mockResolvedValueOnce(restored('job-a'))
  act(() => beginJobUndo(client, restored('job-a')))
  await act(async () => undoJobDelete())
  expect(state.current).toMatchObject({
    job: null,
    restoring: false,
    notice: 'Restored “Title job-a”.',
  })
  act(() => void vi.advanceTimersByTime(5_000))
  expect(state.current.notice).toBeNull()

  for (const [failure, text] of [
    [new ApiError(404, 'not_found', 'gone'), 'That job can’t be restored any more'],
    [new ApiError(409, 'conflict', 'Already open elsewhere'), 'Already open elsewhere'],
    [new Error('offline'), 'Couldn’t restore that job. Try again.'],
  ] as const) {
    api.apiFetch.mockRejectedValueOnce(failure)
    act(() => beginJobUndo(client, restored('job-c')))
    await act(async () => undoJobDelete())
    expect(state.current.error).toBe(text)
    expect(state.current.restoring).toBe(false)
  }
})

test('Undo is offered for 10 seconds, and a second press while restoring sends one request', async () => {
  const state = undo()
  act(() => beginJobUndo(client, restored('job-a')))
  act(() => void vi.advanceTimersByTime(9_999))
  expect(state.current.job?.id).toBe('job-a')
  act(() => void vi.advanceTimersByTime(1))
  expect(state.current.job).toBeNull()

  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 2, max: 6 }), async (presses) => {
      resetJobUndo()
      api.apiFetch.mockReset().mockReturnValue(new Promise(() => {}))
      act(() => beginJobUndo(client, restored('job-a')))
      await act(async () => {
        for (let i = 0; i < presses; i++) void undoJobDelete()
      })
      expect(api.apiFetch).toHaveBeenCalledTimes(1)
      const [path, init] = api.apiFetch.mock.calls[0] as [string, RequestInit]
      expect(path).toBe('jobs/job-a/restore')
      expect(init.method).toBe('POST')
      dismissJobUndo()
    }),
    { numRuns: 8 },
  )
})
