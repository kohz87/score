import { cleanup, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { coderDetail } from '../bold-team-fixtures.ts'
import { disposeRoomTest, jsonResponse, renderInRoom } from '../room/room-test-utils.tsx'
import { ScoreSections } from './ScoreSections.tsx'

// RT.U1-14: without pairing the texts and notes are left out. The page says that, and never that there are none.
afterEach(() => {
  cleanup()
  disposeRoomTest()
  vi.unstubAllGlobals()
})

test('in a browser that isn’t paired, the profile and the notes say so instead of showing none', async () => {
  const error = { code: 'not_paired', message: 'Pair this browser first.' }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => jsonResponse({ error }, 401)),
  )
  const agent = {
    ...coderDetail,
    ...{ id: 'helper', engine: 'score' as const, runtime: 'score' as const },
    ...{ memory: [], needsPairing: true as const },
  }
  renderInRoom(<ScoreSections agent={agent} menu={null} files={null} onCloseFiles={() => {}} />)
  expect(
    await screen.findByText(/Pair this browser with Score to see this agent’s profile\./),
  ).toBeDefined()
  expect(
    await screen.findByText(/Pair this browser with Score to see what it remembers\./),
  ).toBeDefined()
  expect(
    screen
      .getAllByRole('link', { name: 'Open the pairing page' })
      .map((link) => link.getAttribute('href')),
  ).toContain('/pair')
  expect(screen.queryByText('Nothing written yet.')).toBeNull()
  expect(screen.queryByText('Nothing remembered yet.')).toBeNull()
})
