import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import type { View } from '../bold-shell-model.ts'
import { ChatTools } from './ChatTools.tsx'
import { ShellToolsContext, type ShellTools } from './shell-tools.ts'
import { MoreSheet } from './MoreSheet.tsx'
import { ShellRail, ShellTabBar, type NavProps } from './ShellRail.tsx'

// RT.U1-1: the rail and the phone tab bar carry the same destinations, the active one is marked, and the protected
// Settings controls carry their marker. The repo has no jest-dom matchers, so attributes are read directly.

afterEach(cleanup)

function props(overrides: Partial<NavProps> = {}): NavProps {
  return {
    view: 'room' as View,
    badge: '3',
    needsLabel: 'Needs you, 3 waiting',
    needsOpen: false,
    onNeeds: vi.fn(),
    bellRef: createRef<HTMLButtonElement>(),
    inert: false,
    hasMain: false,
    onGo: vi.fn(),
    moreOpen: false,
    onMore: vi.fn(),
    moreRef: createRef<HTMLButtonElement>(),
    ...overrides,
  }
}

test('the rail lists the destinations in the prototype’s order, and nothing it doesn’t have', () => {
  render(<ShellRail {...props()} />)
  const nav = screen.getByRole('navigation', { name: 'Main' })
  const labels = Array.from(nav.querySelectorAll('button.bold-rail-item')).map(
    (button) => button.textContent,
  )
  // RT.U1-30: the bell has no word of its own, only its number, and stands first.
  expect(labels).toEqual([
    '3',
    'Home',
    'Chats',
    'Tasks',
    'Workflows',
    'Code',
    'Knowledge',
    'Boards',
    'Apps',
    'Screens',
    'Agents',
    'Reports',
    'Connectors',
    'Settings',
  ])
  expect(nav.querySelectorAll('.bold-rail-div')).toHaveLength(2)
  expect(nav.querySelector('.bold-rail-space')).not.toBeNull()
})

test('the active destination is the current page, and the bell says its full name and count', () => {
  render(<ShellRail {...props({ view: 'tasks' })} />)
  const tasks = screen.getByRole('button', { name: 'Tasks' })
  expect(tasks.getAttribute('aria-current')).toBe('page')
  expect(tasks.classList.contains('on')).toBe(true)
  const needs = screen.getByRole('button', { name: 'Needs you, 3 waiting' })
  expect(needs.getAttribute('aria-current')).toBeNull()
  expect(needs.getAttribute('data-protected')).toBe('raised')
  const count = needs.querySelector('.bold-nav-count')
  expect(count?.textContent).toBe('3')
  expect(count?.getAttribute('data-protected')).toBe('inline-flex')
})

test('no count is drawn when the badge is null', () => {
  render(<ShellRail {...props({ badge: null })} />)
  expect(document.querySelector('.bold-nav-count')).toBeNull()
})

test.each([
  ['rail', ShellRail],
  ['phone bar', ShellTabBar],
])('the bell of the %s opens the panel, says so, and never scrolls away', (_, Bar) => {
  const p = props()
  const { rerender } = render(<Bar {...p} />)
  const bell = screen.getByRole('button', { name: 'Needs you, 3 waiting' })
  expect(bell.getAttribute('aria-haspopup')).toBe('dialog')
  expect(bell.getAttribute('aria-expanded')).toBe('false')
  expect(bell.closest('.bold-rail-scroll')).toBeNull()
  fireEvent.click(bell)
  expect(p.onNeeds).toHaveBeenCalledOnce()
  expect(p.onGo).not.toHaveBeenCalled()
  rerender(<Bar {...p} needsOpen />)
  expect(bell.getAttribute('aria-expanded')).toBe('true')
})

test('Settings is protected in the rail', () => {
  render(<ShellRail {...props()} />)
  const settings = screen.getByRole('button', { name: 'Settings' })
  expect(settings.getAttribute('data-protected')).toBe('raised')
  expect(settings.classList.contains('gear')).toBe(true)
})

test('a click on a destination calls onGo with its address', () => {
  const p = props()
  render(<ShellRail {...p} />)
  fireEvent.click(screen.getByRole('button', { name: 'Knowledge' }))
  expect(p.onGo).toHaveBeenLastCalledWith('/b/knowledge')
  fireEvent.click(screen.getByRole('button', { name: 'Chats' }))
  expect(p.onGo).toHaveBeenLastCalledWith('/b')
})

// RT.U1-16: the prototype's rail has neither, so both stand at the head of the chat list.
const tools = (over: Partial<ShellTools> = {}): ShellTools => ({
  searchOpen: false,
  openSearch: vi.fn(),
  openTerminal: null,
  ...over,
})
const chatTools = (value: ShellTools) =>
  render(
    <ShellToolsContext value={value}>
      <ChatTools />
    </ShellToolsContext>,
  )

test('Search stands at the head of the chat list and reports its state', () => {
  const value = tools({ searchOpen: true })
  chatTools(value)
  const search = screen.getByRole('button', { name: 'Search' })
  expect(search.getAttribute('aria-haspopup')).toBe('dialog')
  expect(search.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(search)
  expect(value.openSearch).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', { name: 'Terminal' })).toBeNull()
})

test('Terminal stands beside it, with its shortcut, when the server offers one', () => {
  const openTerminal = vi.fn()
  chatTools(tools({ openTerminal }))
  const terminal = screen.getByRole('button', { name: 'Terminal' })
  expect(terminal.getAttribute('aria-keyshortcuts')).toBe('Control+` Meta+`')
  fireEvent.click(terminal)
  expect(openTerminal).toHaveBeenCalledOnce()
})

test('the rail is inert while asked, and the score word goes to the team room', () => {
  const p = props({ inert: true })
  render(<ShellRail {...p} />)
  expect(screen.getByRole('navigation', { name: 'Main' }).hasAttribute('inert')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Score, go to the team room' }))
  expect(p.onGo).toHaveBeenLastCalledWith('/b')
})

test('every view has an icon, so no rail item is blank', () => {
  render(<ShellRail {...props()} />)
  for (const item of screen
    .getByRole('navigation', { name: 'Main' })
    .querySelectorAll('button.bold-rail-item')) {
    expect(item.querySelector('svg')).not.toBeNull()
  }
})

test('the phone bar holds the phone destinations, then More, then Settings', () => {
  render(<ShellTabBar {...props({ view: 'screens' })} />)
  const nav = screen.getByRole('navigation', { name: 'Main' })
  const labels = Array.from(nav.querySelectorAll('button')).map((button) => button.textContent)
  expect(labels).toEqual(['Chats', 'Tasks', '3', 'Screens', 'More', 'Settings'])
  expect(screen.getByRole('button', { name: 'Screens' }).getAttribute('aria-current')).toBe('page')
  const more = screen.getByRole('button', { name: 'More' })
  expect(more.getAttribute('aria-haspopup')).toBe('dialog')
  expect(more.getAttribute('aria-expanded')).toBe('false')
  expect(more.getAttribute('data-protected')).toBe('raised')
  expect(nav.querySelector('.bold-tab-settings')?.getAttribute('data-protected')).toBe('raised')
  expect(nav.querySelector('.bold-tab-count')?.textContent).toBe('3')
})

test('with a main agent the phone bar begins with Home, in the place of Screens', () => {
  render(<ShellTabBar {...props({ view: 'home', hasMain: true })} />)
  const nav = screen.getByRole('navigation', { name: 'Main' })
  const labels = Array.from(nav.querySelectorAll('button')).map((button) => button.textContent)
  expect(labels).toEqual(['Home', 'Chats', 'Tasks', '3', 'More', 'Settings'])
  expect(screen.getByRole('button', { name: 'Home' }).getAttribute('aria-current')).toBe('page')
})

test('More reports its open state and calls onMore; Settings in the bar goes to settings', () => {
  const p = props({ moreOpen: true })
  render(<ShellTabBar {...p} />)
  const more = screen.getByRole('button', { name: 'More' })
  expect(more.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(more)
  expect(p.onMore).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(p.onGo).toHaveBeenLastCalledWith('/b/settings')
})

test('More lists every destination, Search and Terminal, and a pick closes the sheet before it acts', () => {
  const onClose = vi.fn()
  const onGo = vi.fn(() => expect(onClose).toHaveBeenCalledOnce())
  const onTerminal = vi.fn()
  render(
    <MoreSheet
      view="agents"
      terminal={true}
      onGo={onGo}
      onSearch={vi.fn()}
      onTerminal={onTerminal}
      onClose={onClose}
    />,
  )
  const sheet = screen.getByRole('dialog', { name: 'Go to' })
  expect(sheet.isConnected).toBe(true)
  expect(sheet.querySelectorAll('.bold-more-item')).toHaveLength(15)
  expect(screen.getByRole('button', { name: 'Agents' }).getAttribute('aria-current')).toBe('page')
  expect(screen.getByRole('button', { name: 'Settings' }).getAttribute('data-protected')).toBe(
    'raised',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Knowledge' }))
  expect(onGo).toHaveBeenLastCalledWith('/b/knowledge')
  fireEvent.click(screen.getByRole('button', { name: 'Terminal' }))
  expect(onTerminal).toHaveBeenCalledOnce()
})

// Escape raises `cancel` before the queued `close`: the shell must hear it at once, or an immediate reopen is lost.
test('Escape closes More and tells the shell without waiting for the close event', () => {
  const onClose = vi.fn()
  render(
    <MoreSheet
      view="room"
      terminal={false}
      onGo={vi.fn()}
      onSearch={vi.fn()}
      onTerminal={vi.fn()}
      onClose={onClose}
    />,
  )
  fireEvent(
    screen.getByRole('dialog', { name: 'Go to' }),
    new Event('cancel', { cancelable: true }),
  )
  expect(onClose).toHaveBeenCalled()
})

test('More leaves Terminal out when the server offers none', () => {
  render(
    <MoreSheet
      view="room"
      terminal={false}
      onGo={vi.fn()}
      onSearch={vi.fn()}
      onTerminal={vi.fn()}
      onClose={vi.fn()}
    />,
  )
  expect(screen.queryByRole('button', { name: 'Terminal' })).toBeNull()
})
