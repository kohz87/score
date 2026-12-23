import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { BotScreenStatus } from '@score/contract'
import { choose, renderLiveScreen } from './BoldScreen-helpers.tsx'

let status: BotScreenStatus = { state: 'off' }
let calls = 0

beforeEach(() => {
  status = { state: 'off' }
  calls = 0
  window.localStorage.clear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      calls++
      return new Response(JSON.stringify(status), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('running shows the frame, scaled by its size, with no handlers', async () => {
  status = { state: 'running', width: 960, height: 600, frameSeq: 3 }
  renderLiveScreen()
  const img = (await screen.findByAltText('builder’s screen, live')) as HTMLImageElement
  expect(img.getAttribute('src')).toBe('/api/agents/builder/bot-screen/frame?seq=3')
  expect(img.style.aspectRatio).toBe('960 / 600')
  expect(screen.getByText('Watching · read-only')).toBeDefined()
  // One desktop only: no recorded window stands beside the live picture.
  expect(screen.queryByRole('group', { name: 'Terminal' })).toBeNull()
})

test.each([
  [{ state: 'off' }, 'The screen is off.'],
  [
    { state: 'sandboxed' },
    'This screen runs inside the agent’s sandbox, where Score can’t show it.',
  ],
  [
    { state: 'unavailable', reason: 'Bridge is down.' },
    'Score can’t show this screen. Bridge is down.',
  ],
] as [BotScreenStatus, string][])('%j shows its line', async (value, text) => {
  status = value
  renderLiveScreen()
  expect(await screen.findByText(`${text} This is its last recorded step.`)).toBeDefined()
  // Without a live picture the desktop is the last recorded step, and there is nothing to take over.
  expect(screen.getByRole('group', { name: 'Terminal' })).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Take over' })).toBeNull()
})

test('human is a protected privacy line', async () => {
  status = { state: 'human' }
  renderLiveScreen()
  const line = (await screen.findByText('Someone else took over in the Hermes app')).parentElement!
  expect(line.hasAttribute('data-protected')).toBe(true)
})

test('the frame URL changes only when frameSeq changes', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  status = { state: 'running', width: 10, height: 10, frameSeq: 1 }
  renderLiveScreen()
  const img = () => screen.getByAltText('builder’s screen, live').getAttribute('src')
  await waitFor(() => expect(img()).toContain('seq=1'))
  const before = calls
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100)
  })
  expect(calls).toBeGreaterThan(before)
  expect(img()).toContain('seq=1')
  status = { state: 'running', width: 10, height: 10, frameSeq: 2 }
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100)
  })
  await waitFor(() => expect(img()).toContain('seq=2'))
})

test('hiding stops polling and is remembered; showing resumes', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  status = { state: 'running', width: 10, height: 10, frameSeq: 1 }
  renderLiveScreen()
  await screen.findByAltText('builder’s screen, live')
  choose('Hide the live picture')
  expect(screen.queryByAltText('builder’s screen, live')).toBeNull()
  expect(window.localStorage.getItem('score.botScreen.hidden')).toBe('1')
  const before = calls
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000)
  })
  expect(calls).toBe(before)
  choose('Show the live picture')
  await screen.findByAltText('builder’s screen, live')
})

test('starts without the picture when it was hidden before, without asking', async () => {
  window.localStorage.setItem('score.botScreen.hidden', '1')
  renderLiveScreen()
  expect(screen.getByText(/The live picture is hidden/)).toBeDefined()
  expect(screen.getByRole('group', { name: 'Terminal' })).toBeDefined()
  expect(calls).toBe(0)
})

test('no polling while the page is hidden', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  status = { state: 'running', width: 10, height: 10, frameSeq: 1 }
  renderLiveScreen()
  await screen.findByAltText('builder’s screen, live')
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const before = calls
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000)
  })
  expect(calls).toBe(before)
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
})
