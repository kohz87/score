import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { shellFetch } from './BoldShell-fetch.ts'
import { open, shellState } from './BoldShell-helpers.tsx'
import { fullTopic, plainTopic, runTopic } from './BoldShell-run-fixtures.ts'

// RT.U1-5: the panel's full screen keeps the room mounted and ends by itself; its width is the person's.
const openWithDraft = (path: string) => {
  const drafts = [
    {
      kind: 'draft',
      id: 'draft-notes',
      agentId: 'designer',
      title: 'Release notes',
      target: { kind: 'workspace', path: 'docs/notes.md' },
      at: '2026-10-24T10:20:00.000Z',
    },
  ]
  shellState.resultsFixture = { asOfSeq: 2, items: drafts, screens: [] }
  shellState.workbenchFixture = { asOfSeq: 2, files: [], looseComments: [], drafts, screens: [] }
  shellState.runJobs = [{ ...fullTopic(plainTopic as unknown as typeof runTopic), recipe: null }]
  return open(path, [plainTopic])
}

/** A team room that has loaded: its messages, job and composer. */
const loaded = () => {
  shellState.runJobs = [{ ...fullTopic(plainTopic as unknown as typeof runTopic), recipe: null }]
  return open('/b', [plainTopic])
}

const column = () => document.querySelector<HTMLElement>('.roomcol')!
const fullScreen = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Make the panel full screen' }))

afterEach(() => window.localStorage.removeItem('score.panel.width'))

test('a half-typed message survives full screen and back, on the same element', async () => {
  loaded()
  const box = await screen.findByRole<HTMLTextAreaElement>('combobox', { name: /^Message/ })
  fireEvent.change(box, { target: { value: 'half a thought' } })
  fullScreen()
  expect(column().hidden).toBe(true)
  expect(screen.queryByRole('separator', { name: 'Panel width' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Back to the chat' }))
  expect(column().hidden).toBe(false)
  expect(screen.getByRole('combobox', { name: /^Message/ })).toBe(box)
  expect(box.value).toBe('half a thought')
})

test('Escape leaves full screen and lands on its button; a dialog keeps its own Escape', async () => {
  open('/b')
  fullScreen()
  const dialog = document.createElement('div')
  dialog.setAttribute('role', 'dialog')
  document.body.append(dialog)
  try {
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(column().hidden).toBe(true)
  } finally {
    dialog.remove()
  }
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(column().hidden).toBe(false)
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Make the panel full screen' }),
    ),
  )
})

test('opening a file from Results in full screen shows the viewer over the chat', async () => {
  openWithDraft('/b?job=job-plain')
  const row = await screen.findByRole('link', { name: /Release notes/ })
  fullScreen()
  fireEvent.click(row)
  expect(column().hidden).toBe(false)
  expect(await screen.findByRole('dialog', { name: 'Workbench viewer' })).toBeDefined()
})

test('a row whose viewer is already open behind full screen still brings the viewer back', async () => {
  const router = openWithDraft('/b?job=job-plain')
  fireEvent.click(await screen.findByRole('link', { name: /Release notes/ }))
  await screen.findByRole('dialog', { name: 'Workbench viewer' })
  const search = router.state.location.search
  fullScreen()
  fireEvent.click(screen.getByRole('link', { name: /Release notes/ }))
  expect(router.state.location.search).toBe(search)
  expect(column().hidden).toBe(false)
})

test('Escape in full screen is not taken by a viewer hidden behind it', async () => {
  openWithDraft('/b?job=job-plain')
  fireEvent.click(await screen.findByRole('link', { name: /Release notes/ }))
  await screen.findByRole('dialog', { name: 'Workbench viewer' })
  fullScreen()
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(column().hidden).toBe(false)
  expect(screen.getByRole('dialog', { name: 'Workbench viewer' })).toBeDefined()
})

test('full screen ends when the conversation changes, not when only the panel’s own view does', async () => {
  const router = open('/b')
  fullScreen()
  await act(async () => {
    await router.navigate('/b?work=graph')
  })
  expect(column().hidden).toBe(true)
  await act(async () => {
    await router.navigate('/b?job=job-other')
  })
  expect(column().hidden).toBe(false)
})

test('Chats in the rail ends full screen though the address stays the same', async () => {
  for (const path of ['/b', '/b?work=graph']) {
    open(path)
    fullScreen()
    expect(column().hidden).toBe(true)
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', {
        name: /^Chats/,
      }),
    )
    await waitFor(() => expect(column().hidden).toBe(false))
    cleanup()
  }
})

test('another chat starts on its own Results, unless its link asks for a tab', async () => {
  const router = open('/b')
  const picked = () => screen.getByRole('tab', { selected: true }).textContent
  fireEvent.click(screen.getByRole('tab', { name: 'Info' }))
  await act(async () => router.navigate('/b?job=job-other'))
  expect(picked()).toBe('Info')
  await act(async () => router.navigate('/b?with=builder'))
  expect(picked()).toBe('Results')
  fireEvent.click(screen.getByRole('tab', { name: 'Info' }))
  await act(async () => router.navigate('/b?room=room-two'))
  expect(picked()).toBe('Results')
  await act(async () => router.navigate('/b?jobs=1'))
  await waitFor(() => expect(picked()).toBe('Info'))
})

test('without room for a 640px chat column the panel opens over the chat, at any window width', async () => {
  vi.stubGlobal('innerWidth', 1240)
  openWithDraft('/b?job=job-plain')
  expect(screen.queryByRole('separator', { name: 'Panel width' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Results' }))
  const panel = await screen.findByRole('complementary', { name: 'Side panel' })
  expect(panel.getAttribute('aria-modal')).toBe('true')
  expect(column().hasAttribute('inert')).toBe(true)
  // The viewer opens over the sheet, not in the inert column under it.
  fireEvent.click(await within(panel).findByRole('link', { name: /Release notes/ }))
  const viewer = await screen.findByRole('dialog', { name: 'Workbench viewer' })
  expect(viewer.closest('[inert]')).toBeNull()
  expect(viewer.className).toContain('phone')
})

test('hiding the panel under an open viewer keeps focus in the viewer, and closing it then goes to Show panel', async () => {
  openWithDraft('/b?job=job-plain')
  fireEvent.click(await screen.findByRole('link', { name: /Release notes/ }))
  const close = await screen.findByRole('button', { name: 'Close the viewer' })
  const hide = screen.getByRole('button', { name: 'Hide the panel' })
  hide.focus()
  fireEvent.click(hide)
  await waitFor(() => expect(document.activeElement).toBe(close))
  fireEvent.click(close)
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show panel' })),
  )
})

test('the width is moved by key, kept on this device, and a double-click gives the default back', () => {
  // Wide enough that the default width and one step more leave the chat column its 640px.
  vi.stubGlobal('innerWidth', 1680)
  open('/b')
  const separator = () => screen.getByRole('separator', { name: 'Panel width' })
  const now = () => Number(separator().getAttribute('aria-valuenow'))
  expect(now()).toBe(460)
  fireEvent.keyDown(separator(), { key: 'ArrowLeft' })
  expect(now()).toBe(476)
  expect(window.localStorage.getItem('score.panel.width')).toBe('476')
  expect(document.querySelector<HTMLElement>('.bold-sidecol')!.style.width).toBe('476px')
  fireEvent.doubleClick(separator())
  expect(now()).toBe(460)
})

test('a narrow window clamps the width it shows and keeps the one the person chose', () => {
  vi.stubGlobal('innerWidth', 1400)
  window.localStorage.setItem('score.panel.width', '800')
  open('/b')
  const separator = screen.getByRole('separator', { name: 'Panel width' })
  expect(Number(separator.getAttribute('aria-valuenow'))).toBeLessThan(800)
  expect(window.localStorage.getItem('score.panel.width')).toBe('800')
})

test('Activity follows the messages the room has loaded, older pages included, and asks for nothing more', async () => {
  const step = (id: string, args: string, minute: number) => ({
    id,
    roomId: 'team-room',
    author: { kind: 'agent', agentId: 'builder' },
    to: [],
    parts: [{ kind: 'tool', tool: 'bash', args, result: null, status: 'ok' }],
    createdAt: `2026-10-24T09:0${minute}:00.000Z`,
    streaming: false,
    refs: [],
  })
  const asked: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname !== '/api/rooms/team-room/messages') return shellFetch(input)
      asked.push(url.search)
      const earlier = url.searchParams.get('before') === 'c1'
      return Promise.resolve(
        Response.json({
          asOfSeq: 1,
          items: [earlier ? step('m1', 'first command', 1) : step('m2', 'second command', 2)],
          nextCursor: earlier ? null : 'c1',
          jobId: null,
        }),
      )
    }),
  )
  loaded()
  const activity = await screen.findByRole('tab', { name: 'Activity 1' })
  fireEvent.click(activity)
  const panel = screen.getByRole('tabpanel')
  expect(within(panel).getByText('second command')).toBeDefined()
  expect(within(panel).getByText(/Steps of earlier messages/)).toBeDefined()
  fireEvent.click(await screen.findByRole('button', { name: /earlier/i }))
  expect(await within(panel).findByText('first command')).toBeDefined()
  expect(within(panel).queryByText(/Steps of earlier messages/)).toBeNull()
  expect(screen.getByRole('tab', { name: 'Activity 2' })).toBeDefined()
  // The room alone reads its newest page twice (with the panel's collectors off too); the panel adds no request.
  expect(asked).toEqual(['?limit=50&all=1', '?limit=50&all=1', '?limit=50&all=1&before=c1'])
})
