import { act, screen } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { expect, test, vi } from 'vitest'
import { open } from '../BoldShell-helpers.tsx'

// RT.U1-6 review: a later reread (a job starting to wait changes what is read) must not bring back "Loading…", which
// is a live region and was spoken each time.
const reads = vi.hoisted(() => ({ ready: false, listeners: new Set<() => void>() }))

vi.mock('./use-needs-everywhere.ts', () => ({
  useNeedsEverywhere: () => ({
    sections: [],
    asks: [],
    signIns: [],
    programs: [],
    goals: [],
    total: 0,
    ready: useSyncExternalStore(
      (listener) => {
        reads.listeners.add(listener)
        return () => reads.listeners.delete(listener)
      },
      () => reads.ready,
    ),
    incomplete: false,
    teamId: null,
    fenced: false,
    jobsByRoom: {},
  }),
}))

const setReady = (ready: boolean) =>
  act(() => {
    reads.ready = ready
    for (const listener of reads.listeners) listener()
  })

test('“Loading…” shows only until the first complete read', async () => {
  open('/b/needs-you')
  expect(await screen.findByText('Loading…')).toBeDefined()
  setReady(true)
  expect(screen.getByText('Nothing waiting.')).toBeDefined()
  setReady(false)
  expect(screen.queryByText('Loading…')).toBeNull()
  expect(screen.getByText('Nothing waiting.')).toBeDefined()
})
