import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import { agents, open, shellState } from './BoldShell-helpers.tsx'
import { PHONE, SHEET } from './bold-shell-model.ts'

const shellBanners = () =>
  screen.queryAllByRole('banner').filter((item) => !item.classList.contains('bold-room-head'))

test('/b draws the frame, and the rail has no agent row', async () => {
  open('/b')
  // RT.U1-1: the top bar is gone; the rail is the only navigation.
  // The only banner left is the chat's own head; the shell draws no top bar.
  expect(shellBanners()).toEqual([])
  expect(screen.getAllByRole('navigation', { name: 'Main' })).toHaveLength(1)
  expect(screen.getByRole('main')).toBeDefined()
  expect(screen.getByRole('complementary', { name: 'Side panel' })).toBeDefined()
  expect(screen.getByRole('button', { name: 'Score, go to the team room' })).toBeDefined()
  expect(screen.getByRole('button', { name: 'Agents' })).toBeDefined()
  // The title has no switcher: the chat list switches chats, and the room menu keeps the older ones.
  expect(screen.getByRole('heading', { name: 'Team room' })).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Team room' })).toBeNull()

  // Decision 184: the shell has no agent row; who needs you is the count on Chats and the chat rows.
  expect(screen.queryByRole('group', { name: /Your team/ })).toBeNull()
  expect(screen.queryByText('Rings show progress')).toBeNull()
  expect(document.querySelector('.dock, .ring')).toBeNull()
  const nav = screen.getByRole('navigation', { name: 'Main' })
  expect(
    within(nav)
      .getAllByRole('button')
      .map((button) => button.textContent?.replace(/\d+$/, '')),
  ).toEqual(expect.arrayContaining(['Chats', 'Agents']))
})

test('a phone shows the tab bar with More and opens the side panel as a sheet', async () => {
  shellState.phone = true
  open('/b?open=1')
  const nav = screen.getByRole('navigation', { name: 'Main' })
  for (const label of ['Chats', 'Tasks', 'Needs you', 'Screens', 'More', 'Settings'])
    expect(within(nav).getByRole('button', { name: new RegExp(`^${label}`) })).toBeDefined()
  expect(within(nav).getAllByRole('button')).toHaveLength(6)
  // Agents, Knowledge and Search are one press away, in More.
  fireEvent.click(within(nav).getByRole('button', { name: 'More' }))
  const more = screen.getByRole('dialog', { name: 'Go to' })
  for (const label of ['Chats', 'Tasks', 'Knowledge', 'Screens', 'Agents', 'Settings', 'Search'])
    expect(within(more).getByRole('button', { name: label })).toBeDefined()
  fireEvent.click(within(more).getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog', { name: 'Go to' })).toBeNull()
  expect(screen.queryByRole('complementary', { name: 'Side panel' })).toBeNull()
  expect(screen.queryByRole('group', { name: /Your team/ })).toBeNull()
  const openPanel = screen.getByRole('button', { name: 'Results' })
  expect(openPanel.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(openPanel)
  const panel = screen.getByRole('complementary', { name: 'Side panel' })
  expect(panel.getAttribute('aria-modal')).toBe('true')
  expect(openPanel.getAttribute('aria-expanded')).toBe('true')
  expect(nav.hasAttribute('inert')).toBe(true)
  expect(document.querySelector('.roomcol')?.hasAttribute('inert')).toBe(true)
  const close = screen.getByRole('button', { name: 'Close side panel' })
  await waitFor(() => expect(document.activeElement).toBe(close))
  fireEvent.click(close)
  expect(screen.queryByRole('complementary', { name: 'Side panel' })).toBeNull()
  expect(document.getElementById('bold-side-panel')).not.toBeNull()
  expect(document.querySelector('.bold-sidecol')?.hasAttribute('hidden')).toBe(true)
  expect(nav.hasAttribute('inert')).toBe(false)
  expect(document.querySelector('.roomcol')?.hasAttribute('inert')).toBe(false)
  const openPanelAgain = screen.getByRole('button', { name: 'Results' })
  await waitFor(() => expect(document.activeElement).toBe(openPanelAgain))
})

test('Agents, Knowledge and Settings are real pages, and the search button and Ctrl+K open the palette', async () => {
  open('/b')
  fireEvent.click(screen.getByRole('button', { name: 'Agents' }))
  expect(await screen.findByRole('heading', { name: 'Agents' })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
  expect(screen.getByRole('menuitem', { name: /^Pause everyone/ })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(await screen.findByRole('heading', { name: 'Settings' })).toBeDefined()
  expect(await screen.findByRole('heading', { name: 'Connections' })).toBeDefined()

  // The rail has no Search (RT.U1-16): it stands at the head of the chat list, and Ctrl+K is for every page.
  expect(screen.queryByRole('button', { name: 'Search' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Chats' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Search' }))
  const palette = await screen.findByRole('dialog', { name: 'Search and commands' })
  fireEvent.click(within(palette).getByRole('button', { name: 'Close search' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
  expect(await screen.findByRole('dialog', { name: 'Search and commands' })).toBeDefined()
})

test('Look choices apply to the whole bold shell', async () => {
  window.localStorage.setItem('score.theme', 'light')
  window.localStorage.setItem('score.textScale', '1.15')
  open('/b')
  const shell = document.querySelector<HTMLElement>('.bold-shell')!
  await waitFor(() => expect(shell.dataset.look).toBe('light'))
  expect(shell.style.getPropertyValue('--scale')).toBe('1.15')
})

test.each(['ctrlKey', 'metaKey'])(
  '%s+K does nothing while the palette is already open',
  async (modifier) => {
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
      run(0)
      return 1
    })
    open('/b')
    const trigger = screen.getByRole('button', { name: 'Search' })
    trigger.focus()
    fireEvent.click(trigger)
    const palette = await screen.findByRole('dialog', { name: 'Search and commands' })
    fireEvent.keyDown(document, { key: 'k', [modifier]: true })
    expect(screen.getByRole('dialog', { name: 'Search and commands' })).toBeDefined()
    fireEvent.click(within(palette).getByRole('button', { name: 'Close search' }))
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  },
)

test('the index opens the new shell', async () => {
  const bold = open('/')
  await waitFor(() => expect(bold.state.location.pathname).toBe('/b'))
})

test('the shell mounts the notification bridge and the update banner', async () => {
  open('/b')
  expect(await screen.findByTestId('notification-bridge')).toBeDefined()
  expect(screen.getByTestId('update-banner')).toBeDefined()
})

// was: 'a removed agent leaves the dock and the Direct list; one setting up stays in the dock only' (the dock is gone, 184)
test('a removed agent, and one still setting up, are not in the Direct list', async () => {
  const base = agents[1]!
  shellState.extraAgents = [
    {
      ...base,
      id: 'gone',
      name: 'gone',
      lifecycle: {
        state: 'removed',
        incarnationId: '00000000-0000-4000-8000-000000000001',
        operationId: null,
      },
    },
    {
      ...base,
      id: 'fresh',
      name: 'fresh',
      lifecycle: {
        state: 'setting_up',
        incarnationId: '00000000-0000-4000-8000-000000000002',
        operationId: '00000000-0000-4000-8000-000000000003',
      },
    },
  ]
  open('/b')
  const chats = await screen.findByRole('complementary', { name: 'Chats' })
  const direct = within(within(chats).getByRole('heading', { name: 'Direct' }).parentElement!)
  await direct.findByRole('link', { name: /builder/ })
  expect(direct.queryByRole('link', { name: /gone/ })).toBeNull()
  expect(direct.queryByRole('link', { name: /fresh/ })).toBeNull()
})

// RT.U1-1: the phone's top bar is gone. The bar at the bottom holds the phone destinations and nothing else; the
// terminal moved into More, and one width rule decides when the bar replaces the rail.
test('a phone has one bar, at the bottom, and reaches the terminal through More', async () => {
  shellState.phone = true
  shellState.terminalFixture = { terminal: true, terminalUnavailable: null }
  const router = open('/b')
  const nav = screen.getByRole('navigation', { name: 'Main' })
  expect(nav.className).toBe('bold-tabbar')
  // The only banner left is the chat's own head; the shell draws no top bar.
  expect(shellBanners()).toEqual([])
  expect(document.querySelector('.bold-rail')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Terminal' })).toBeNull()
  fireEvent.click(within(nav).getByRole('button', { name: 'More' }))
  const more = screen.getByRole('dialog', { name: 'Go to' })
  fireEvent.click(await within(more).findByRole('button', { name: 'Terminal' }))
  expect(screen.queryByRole('dialog', { name: 'Go to' })).toBeNull()
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/terminal'))
})

// The script's widths and the stylesheets' are two copies of the same numbers (docs/invariants/v2-runtime.md).
test('the stylesheets switch to the tab bar at the same width as the shell', () => {
  const width = /max-width: (\d+)px/.exec(PHONE)![1]!
  const sheet = /max-width: (\d+)px/.exec(SHEET)![1]!
  const read = (file: string) => readFileSync(`${__dirname}/${file}`, 'utf8')
  // `min-width: N + 1` is the same switch, seen from the other side.
  const widths = (css: string) =>
    new Set([
      ...[...css.matchAll(/@media \(max-width: (\d+)px\)/g)].map((match) => match[1]!),
      ...[...css.matchAll(/@media \(min-width: (\d+)px\)/g)].map((match) =>
        String(Number(match[1]) - 1),
      ),
    ])
  for (const file of [
    'shell/shell-rail.css',
    'bold-topbar.css',
    'bold-base.css',
    'bold-theme.css',
    'room/bold-room-needs.css',
  ])
    expect(widths(read(file)), file).toEqual(new Set([width]))
  // Two files also hold wider layouts (the panel sheet; the first-run screen at 860px): those blocks must not know
  // the tab bar.
  for (const [file, other] of [
    ['bold-responsive.css', sheet],
    ['bold-first-run.css', '860'],
  ] as const) {
    const css = read(file)
    expect(widths(css), file).toEqual(new Set([width, other]))
    const block = css.slice(css.indexOf(`@media (max-width: ${other}px)`))
    expect(block.slice(0, block.indexOf('\n}\n')), file).not.toMatch(/tabbar|76px|96px/)
  }
  // bold-fit.css has no tab-bar rule: its one width rule starts just above the phone, for where the toasts go.
  const fit = read('bold-fit.css')
  expect(fit).not.toMatch(/tabbar|76px|96px|max-width:/)
  expect([...fit.matchAll(/@media \(min-width: (\d+)px\)/g)].map((match) => match[1])).toEqual([
    String(Number(width) + 1),
  ])
})
