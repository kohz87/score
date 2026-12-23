import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { PanelTabs, type PanelTab, type PanelTabsProps } from './PanelTabs.tsx'

afterEach(cleanup)

const TABS: { id: PanelTab; label: string; count?: number }[] = [
  { id: 'results', label: 'Results' },
  { id: 'activity', label: 'Activity', count: 4 },
  { id: 'info', label: 'Info' },
]

function setup(over: Partial<PanelTabsProps> = {}) {
  const props = {
    tabs: TABS,
    active: 'results' as PanelTab,
    onPick: vi.fn(),
    mode: 'open' as const,
    sheet: false,
    onMode: vi.fn(),
    onClose: vi.fn(),
    closeRef: createRef<HTMLButtonElement>(),
    ...over,
  }
  render(<PanelTabs {...props} />)
  return props
}

test('a named tab list: selected tab, controls, count and roving focus', () => {
  setup()
  expect(screen.getByRole('tablist', { name: 'Panel' })).toBeTruthy()
  const results = screen.getByRole('tab', { name: 'Results' })
  const activity = screen.getByRole('tab', { name: /Activity/ })
  expect(results.getAttribute('aria-selected')).toBe('true')
  expect(activity.getAttribute('aria-selected')).toBe('false')
  expect(results.id).toBe('bold-panel-tab-results')
  expect(results.getAttribute('aria-controls')).toBe('bold-panel-body')
  expect(results.tabIndex).toBe(0)
  expect(activity.tabIndex).toBe(-1)
  expect(activity.textContent).toContain('4')
})

test('arrow keys move and pick, wrapping at the ends; Home and End go to the ends', () => {
  const props = setup({ active: 'activity' })
  const activity = screen.getByRole('tab', { name: /Activity/ })
  fireEvent.keyDown(activity, { key: 'ArrowRight' })
  expect(props.onPick).toHaveBeenLastCalledWith('info')
  fireEvent.keyDown(activity, { key: 'ArrowLeft' })
  expect(props.onPick).toHaveBeenLastCalledWith('results')
  fireEvent.keyDown(activity, { key: 'End' })
  expect(props.onPick).toHaveBeenLastCalledWith('info')
  fireEvent.keyDown(activity, { key: 'Home' })
  expect(props.onPick).toHaveBeenLastCalledWith('results')
  fireEvent.keyDown(activity, { key: 'a' })
  expect(props.onPick).toHaveBeenCalledTimes(4)
})

test('clicking a tab picks it', () => {
  const props = setup()
  fireEvent.click(screen.getByRole('tab', { name: 'Info' }))
  expect(props.onPick).toHaveBeenCalledWith('info')
})

test('open: full screen and hide are offered; full screen offers Back to the chat instead', () => {
  const props = setup({ mode: 'open' })
  fireEvent.click(screen.getByRole('button', { name: 'Make the panel full screen' }))
  expect(props.onMode).toHaveBeenLastCalledWith('full')
  fireEvent.click(screen.getByRole('button', { name: 'Hide the panel' }))
  expect(props.onMode).toHaveBeenLastCalledWith('hidden')
  expect(screen.queryByRole('button', { name: 'Close side panel' })).toBeNull()
})

test('full: Back to the chat is offered and hiding is not', () => {
  const props = setup({ mode: 'full' })
  expect(screen.queryByRole('button', { name: 'Hide the panel' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Back to the chat' }))
  expect(props.onMode).toHaveBeenLastCalledWith('open')
})

test('the sheet has only Close, which is the close ref', () => {
  const props = setup({ sheet: true })
  expect(screen.queryByRole('button', { name: 'Make the panel full screen' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Hide the panel' })).toBeNull()
  const close = screen.getByRole('button', { name: 'Close side panel' })
  expect(props.closeRef.current).toBe(close)
  fireEvent.click(close)
  expect(props.onClose).toHaveBeenCalledTimes(1)
})

test('an arrow held with Alt, Ctrl or Meta picks no tab and stays the browser’s', () => {
  const props = setup({ active: 'activity' })
  const activity = screen.getByRole('tab', { name: /Activity/ })
  for (const held of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }])
    // fireEvent answers false when the default was prevented.
    expect(fireEvent.keyDown(activity, { key: 'ArrowLeft', ...held })).toBe(true)
  expect(props.onPick).not.toHaveBeenCalled()
})

// Bug 301 (RT.U1-12): with a fourth tab the one that shows could be cut off or out of sight.
test('the tab that shows is brought into sight: when picked, when a count arrives, when the row narrows', () => {
  const seen: (string | null)[] = []
  const before = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = function (this: Element) {
    seen.push(this.textContent)
  }
  let resized = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(run: () => void) {
        resized = run
      }
      observe() {}
      disconnect() {}
    },
  )
  try {
    const rest = {
      onPick: vi.fn(),
      mode: 'open' as const,
      sheet: true,
      onMode: vi.fn(),
      onClose: vi.fn(),
      closeRef: createRef<HTMLButtonElement>(),
    }
    const tabs = [...TABS.map(({ id, label }) => ({ id, label })), { id: 'file', label: 'File' }]
    const row = (counted: boolean, active: PanelTab) => (
      <PanelTabs
        {...rest}
        active={active}
        tabs={(counted ? [...TABS, tabs[3]!] : tabs) as typeof TABS}
      />
    )
    const { rerender } = render(row(false, 'results'))
    rerender(row(false, 'file'))
    rerender(row(true, 'file'))
    resized()
    expect(seen).toEqual(['Results', 'File', 'File', 'File'])
  } finally {
    Element.prototype.scrollIntoView = before
    vi.unstubAllGlobals()
  }
})
