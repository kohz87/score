import type { WatchMarker } from '@score/contract'
import { act, fireEvent, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import type { ActivityItem } from '../routes/watch/watch-model.ts'
import { builder, choose, frames, markers } from './BoldScreen-helpers.tsx'
import { BoldScreenView, bySlider } from './BoldScreen.tsx'
import { BoldScreenReplay } from './BoldScreenReplay.tsx'

// RT.U1-16: the slider through the recorded steps. Its promises come from the older replay timeline.

afterEach(() => void vi.useRealTimers())

const slider = () => screen.getByRole<HTMLInputElement>('slider', { name: 'Recorded steps' })

function replay(cursor: number | null, locked = false) {
  const onSelect = vi.fn()
  const onLive = vi.fn()
  render(<BoldScreenReplay {...{ markers, cursor, locked, onSelect, onLive }} />)
  return { onSelect, onLive }
}

test('live stands at the last step and says so; Live is pressed only while live', () => {
  const { onSelect } = replay(null)
  expect([slider().min, slider().max, slider().value]).toEqual(['1', '3', '3'])
  expect(slider().getAttribute('aria-valuetext')).toBe('Live')
  expect(screen.getByText('live')).toBeDefined()
  expect(screen.getByRole('button', { name: 'Back to live' }).getAttribute('aria-pressed')).toBe(
    'true',
  )
  fireEvent.change(slider(), { target: { value: '2' } })
  expect(onSelect).toHaveBeenCalledWith(1)
})

test('a replayed step names its place, its kind and its time', () => {
  const { onLive } = replay(1)
  expect(slider().value).toBe('2')
  expect(slider().getAttribute('aria-valuetext')).toMatch(/^Step 2 of 3: Browser at 09:14/)
  expect(screen.getByText('replay · step 2 of 3')).toBeDefined()
  const live = screen.getByRole('button', { name: 'Back to live' })
  expect(live.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(live)
  expect(onLive).toHaveBeenCalledOnce()
})

test('End is live, and so is one step past the last; the other keys stay the slider’s own', () => {
  const { onLive } = replay(2)
  expect(fireEvent.keyDown(slider(), { key: 'ArrowLeft' })).toBe(true)
  expect(fireEvent.keyDown(slider(), { key: 'Home' })).toBe(true)
  expect(onLive).not.toHaveBeenCalled()
  expect(fireEvent.keyDown(slider(), { key: 'ArrowRight' })).toBe(false)
  fireEvent.keyDown(slider(), { key: 'End' })
  expect(onLive).toHaveBeenCalledTimes(2)
})

test('it can’t be moved in control, nor without a step', () => {
  replay(null, true)
  expect(slider().disabled).toBe(true)
})

test('the ⋯ menu goes back 30 seconds, and plays the steps up to live', () => {
  vi.useFakeTimers()
  render(
    <MemoryRouter>
      <BoldScreenView agent={builder} frames={frames} markers={markers} approvals={[]} />
    </MemoryRouter>,
  )
  choose('Back 30 seconds')
  expect(screen.getByText('replay · step 2 of 3')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Back to live' }))
  choose('Play the steps')
  expect(screen.getByText('replay · step 1 of 3')).toBeDefined()
  act(() => void vi.advanceTimersByTime(1000))
  expect(screen.getByText('replay · step 2 of 3')).toBeDefined()
  act(() => void vi.advanceTimersByTime(1000))
  expect(screen.getByText('replay · step 3 of 3')).toBeDefined()
  act(() => void vi.advanceTimersByTime(1000))
  expect(screen.getByText('live')).toBeDefined()
})

// Invariant U1-16c. By time alone, steps of one millisecond stood in another order than on the slider (12, 8, 9, 10).
test('the steps stand in the slider’s order, whatever their times say', () => {
  const at = fc.integer({ min: 0, max: 3 }).map((second) => `2026-10-24T09:00:0${second}.000Z`)
  fc.assert(
    fc.property(fc.array(at, { maxLength: 14 }), (times) => {
      const kept: WatchMarker[] = times.map((time, seq) => ({ seq, at: time, kind: 'command' }))
      const items: ActivityItem[] = times
        .map((time, seq) => ({
          key: `frame-${seq}`,
          kind: 'command' as const,
          text: '',
          at: time,
          seq,
        }))
        .sort((a, b) => b.at.localeCompare(a.at) || b.key.localeCompare(a.key))
      expect(bySlider(kept, items).map((item) => item.seq)).toEqual(
        times.map((_, seq) => times.length - 1 - seq),
      )
    }),
  )
})
