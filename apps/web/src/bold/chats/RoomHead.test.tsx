import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { RoomHead } from './RoomHead.tsx'

afterEach(cleanup)

function head(over: Partial<Parameters<typeof RoomHead>[0]> = {}) {
  return (
    <RoomHead
      kicker="Room · 4 agents"
      title="Launch"
      select={<span>picker</span>}
      chips={<span>chips</span>}
      menu={<button type="button">More</button>}
      panel={null}
      {...over}
    />
  )
}

test('kicker, title and badge sit in the head; the picker, chips and menu follow', () => {
  render(head({ badge: <span>Archived</span> }))
  expect(screen.getByRole('banner')).toBeTruthy()
  expect(screen.getByText('Room · 4 agents')).toBeTruthy()
  expect(
    screen.getByRole('heading', { level: 1, name: 'Launch' }).hasAttribute('data-phone-chat-title'),
  ).toBe(true)
  expect(screen.getByText('Archived')).toBeTruthy()
  expect(screen.getByText('picker')).toBeTruthy()
  expect(screen.getByText('chips')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'More' })).toBeTruthy()
})

test('the title takes the colour it is given and no inline colour otherwise', () => {
  const { rerender } = render(head({ titleColor: 'rgb(1, 2, 3)' }))
  expect(screen.getByRole('heading', { level: 1 }).style.color).toBe('rgb(1, 2, 3)')
  rerender(head())
  expect(screen.getByRole('heading', { level: 1 }).style.color).toBe('')
})

test('no panel means no panel button', () => {
  render(head({ panel: null }))
  expect(screen.queryByRole('button', { name: /Info|Results|Graph/ })).toBeNull()
})

test('the panel button reports its state, controls the side panel, and calls onOpen', () => {
  const onOpen = vi.fn()
  const ref = createRef<HTMLButtonElement>()
  render(head({ panel: { label: 'Info', expanded: true, onOpen, ref } }))
  const button = screen.getByRole('button', { name: 'Info' })
  expect(button.getAttribute('aria-expanded')).toBe('true')
  expect(button.getAttribute('aria-controls')).toBe('bold-side-panel')
  expect(ref.current).toBe(button)
  fireEvent.click(button)
  expect(onOpen).toHaveBeenCalledTimes(1)
})
