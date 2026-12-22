import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { PanelResizer } from './PanelResizer.tsx'

afterEach(cleanup)

beforeAll(() => {
  // jsdom has no pointer capture; the separator only needs the calls to exist.
  if (!HTMLElement.prototype.setPointerCapture) {
    HTMLElement.prototype.setPointerCapture = () => {}
  }
})

function setup(over: { onKey?: (key: string, shift: boolean) => boolean } = {}) {
  const onWidth = vi.fn()
  const onReset = vi.fn()
  const onKey = vi.fn(over.onKey ?? (() => false))
  render(
    <PanelResizer
      width={460}
      min={300}
      max={878}
      onWidth={onWidth}
      onReset={onReset}
      onKey={onKey}
      rightEdge={() => 1440}
    />,
  )
  return {
    separator: screen.getByRole('separator', { name: 'Panel width' }),
    onWidth,
    onReset,
    onKey,
  }
}

function pointer(type: 'pointerDown' | 'pointerMove', clientX: number) {
  return createEvent[type](screen.getByRole('separator'), { button: 0, pointerId: 1, clientX })
}

test('exposes the separator with its bounds and the panel it controls', () => {
  const { separator } = setup()
  expect(separator.getAttribute('aria-orientation')).toBe('vertical')
  expect(separator.getAttribute('aria-controls')).toBe('bold-side-panel')
  expect(separator.getAttribute('aria-valuemin')).toBe('300')
  expect(separator.getAttribute('aria-valuemax')).toBe('878')
  expect(separator.getAttribute('aria-valuenow')).toBe('460')
  expect(separator.tabIndex).toBe(0)
})

test('a drag sets the width from the right edge minus the pointer, and stops when released', () => {
  const { separator, onWidth } = setup()
  fireEvent(separator, pointer('pointerMove', 1000))
  expect(onWidth).not.toHaveBeenCalled()
  fireEvent(separator, pointer('pointerDown', 1000))
  expect(separator.className).toContain('drag')
  fireEvent(separator, pointer('pointerMove', 900))
  expect(onWidth).toHaveBeenLastCalledWith(540)
  fireEvent.pointerUp(separator, { pointerId: 1 })
  expect(separator.className).not.toContain('drag')
  fireEvent(separator, pointer('pointerMove', 800))
  expect(onWidth).toHaveBeenCalledTimes(1)
})

test('a secondary button does not start a drag; a cancelled drag ends', () => {
  const { separator, onWidth } = setup()
  fireEvent(
    separator,
    createEvent.pointerDown(separator, { button: 2, pointerId: 1, clientX: 900 }),
  )
  fireEvent(separator, pointer('pointerMove', 800))
  expect(onWidth).not.toHaveBeenCalled()
  fireEvent(separator, pointer('pointerDown', 900))
  fireEvent.pointerCancel(separator, { pointerId: 1 })
  fireEvent(separator, pointer('pointerMove', 800))
  expect(onWidth).not.toHaveBeenCalled()
})

test('double-click calls the reset', () => {
  const { separator, onReset } = setup()
  fireEvent.doubleClick(separator)
  expect(onReset).toHaveBeenCalledTimes(1)
})

test('a key the handler uses is prevented; one it leaves alone is not', () => {
  const { separator, onKey } = setup({ onKey: (key) => key === 'ArrowLeft' })
  const used = createEvent.keyDown(separator, { key: 'ArrowLeft', shiftKey: true })
  fireEvent(separator, used)
  expect(onKey).toHaveBeenLastCalledWith('ArrowLeft', true)
  expect(used.defaultPrevented).toBe(true)
  const other = createEvent.keyDown(separator, { key: 'a' })
  fireEvent(separator, other)
  expect(onKey).toHaveBeenLastCalledWith('a', false)
  expect(other.defaultPrevented).toBe(false)
})

test('a key held with Alt, Ctrl or Meta is the browser’s, not the separator’s', () => {
  const { separator, onKey } = setup({ onKey: () => true })
  for (const held of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
    const event = createEvent.keyDown(separator, { key: 'ArrowLeft', ...held })
    fireEvent(separator, event)
    expect(event.defaultPrevented).toBe(false)
  }
  expect(onKey).not.toHaveBeenCalled()
})
