import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useNavigate } from 'react-router'
import { expect, test, vi } from 'vitest'
import {
  agents,
  jsonResponse,
  makeJob,
  makeMessage,
  openOtherRooms,
  renderInRoom,
} from './room-test-utils.tsx'
import { BoldTeamRoom } from './BoldTeamRoom.tsx'
import { isPersonBusy } from './menu-primitives.tsx'
import { lastRequest, ParamsProbe, setupRoomTest, stubRoom } from './BoldTeamRoom-helpers.tsx'

setupRoomTest()

/** The divider that opens a topic, found by the title it carries. */
function topicDivider(title: string) {
  const found = screen
    .getAllByRole('separator')
    .find((item) => item.getAttribute('aria-label')?.startsWith(`Topic: ${title},`))
  if (!found) throw new Error(`No divider for the topic ${title}`)
  return found
}

// 3.22.0: the / palette in the chat's composer.
test('typing / opens the palette above the composer: it filters as you type, arrows and Enter pick, Esc closes', async () => {
  stubRoom([makeJob({ id: 'job-1', title: 'Activity feed' })])
  renderInRoom(<BoldTeamRoom agents={agents} />, ['/b'])
  const composer = (await screen.findByRole('combobox', {
    name: /^Message Team room/,
  })) as HTMLTextAreaElement

  fireEvent.change(composer, { target: { value: '/' } })
  const palette = await screen.findByRole('listbox', { name: 'Commands' })
  const names = () =>
    within(palette)
      .getAllByRole('option')
      .map((option) => option.querySelector('.chat-menu-command')?.textContent)
  for (const name of ['/rename', '/done', '/reopen', '/lead', '/add', '/remove', '/workspace'])
    expect(names()).toContain(name)
  // A chat does one job at a time: /new is not offered.
  expect(names()).not.toContain('/new')
  // Each entry carries its one-line description.
  expect(within(palette).getByRole('option', { name: /\/done/ }).textContent).toContain(
    'Close the current job',
  )

  fireEvent.change(composer, { target: { value: '/re' } })
  await waitFor(() =>
    expect(names()).toEqual(expect.arrayContaining(['/rename', '/reopen', '/remove'])),
  )
  expect(names()).not.toContain('/new')

  fireEvent.keyDown(composer, { key: 'ArrowDown' })
  fireEvent.keyDown(composer, { key: 'Enter' })
  await waitFor(() => expect(composer.value).toMatch(/^\/(reopen|remove) ?$/))
  expect(composer.value).not.toBe('/rename ')

  fireEvent.change(composer, { target: { value: '/' } })
  await screen.findByRole('listbox', { name: 'Commands' })
  fireEvent.keyDown(composer, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('listbox', { name: 'Commands' })).toBeNull())
})

test('an unknown /command gets a plain-words hint and nothing is sent', async () => {
  const fetchMock = stubRoom([makeJob({ id: 'job-1', title: 'Activity feed' })])
  renderInRoom(<BoldTeamRoom agents={agents} />, ['/b'])
  const composer = await screen.findByRole('combobox', { name: /^Message Team room/ })
  fireEvent.change(composer, { target: { value: '/frobnicate now' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(
    await screen.findByText('I don’t know /frobnicate. Type / to see the commands.'),
  ).toBeDefined()
  expect(
    fetchMock.mock.calls.some(
      ([url, init]) => String(url).includes('/messages') && init?.method === 'POST',
    ),
  ).toBe(false)
  expect((composer as HTMLTextAreaElement).value).toBe('/frobnicate now')
})

test('/new is refused with the one-job words: nothing is created or sent, and the text stays', async () => {
  const fetchMock = stubRoom([makeJob({ id: 'job-1', title: 'Activity feed' })])
  renderInRoom(<BoldTeamRoom agents={agents} />, ['/b'])
  const composer = (await screen.findByRole('combobox', {
    name: /^Message Team room/,
  })) as HTMLTextAreaElement
  fireEvent.change(composer, { target: { value: '/new Fix login' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(
    await screen.findByText(
      'A chat does one job at a time: start one with /run, or Stop the current job first.',
    ),
  ).toBeDefined()
  expect(composer.value).toBe('/new Fix login')
  expect(lastRequest(fetchMock, '/api/rooms/room-1/jobs', 'POST')).toBeUndefined()
  expect(
    fetchMock.mock.calls.some(
      ([url, init]) => String(url).endsWith('/messages') && init?.method === 'POST',
    ),
  ).toBe(false)
})

test('a failing chat command shows its reason under the composer and keeps what was typed', async () => {
  stubRoom([makeJob({ id: 'job-1', title: 'Activity feed' })])
  renderInRoom(<BoldTeamRoom agents={agents} />, ['/b'])
  const composer = (await screen.findByRole('combobox', {
    name: /^Message Team room/,
  })) as HTMLTextAreaElement
  fireEvent.change(composer, { target: { value: '/add @nobody' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(await screen.findByText(/There is no agent called @nobody/)).toBeDefined()
  expect(composer.value).toBe('/add @nobody')
})

test('with ?job= set and the topics still loading, the composer is held rather than posting to the general conversation', async () => {
  const inner = stubRoom([], { older: true })
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).includes('/api/rooms/room-old/jobs')
      ? gate.then(() => inner(input, init))
      : inner(input, init),
  )
  renderInRoom(<BoldTeamRoom agents={agents} />, ['/b?room=room-old&job=job-old'])
  const held = (await screen.findByRole(
    'combobox',
    { name: /^Message #activity-feed/ },
    { timeout: 4000 },
  )) as HTMLTextAreaElement
  expect(held.disabled).toBe(true)
  expect(held.placeholder).toBe('Loading the job…')
  release()
  await waitFor(() => expect(held.disabled).toBe(false), { timeout: 4000 })
})

// Replaces 'moving to another topic drops its file and keeps the other parameters' (the phone list it used is gone):
// the lifecycle path (Reopen moving to another topic) goes through the same selectJob.
test('reopening another job drops the open file but keeps the other parameters', async () => {
  const closed = makeJob({ id: 'job-closed', title: 'Old import', state: 'closed' })
  // An older chat that still holds two active jobs keeps its dividers, so another job's menu is on screen.
  const fetchMock = stubRoom([
    closed,
    makeJob({ id: 'job-activity', title: 'Activity feed' }),
    makeJob({ id: 'job-notes', title: 'Release notes' }),
  ])
  const fallback = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input) === '/api/jobs/job-closed/reopen' && init?.method === 'POST')
      return jsonResponse({ ...closed, state: 'open' })
    return fallback(input, init)
  })
  renderInRoom(
    <>
      <BoldTeamRoom agents={agents} />
      <ParamsProbe />
    </>,
    ['/b?job=job-activity&file=notes.md&keep=1'],
  )
  await screen.findByRole('separator', { name: 'Topic: Old import, closed' })
  expect(screen.getByTestId('params').textContent).toContain('file=notes.md')
  fireEvent.click(within(topicDivider('Old import')).getByRole('button', { name: 'Job menu' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Reopen' }))
  await waitFor(() => expect(screen.getByTestId('params').textContent).toContain('job=job-closed'))
  const params = new URLSearchParams(screen.getByTestId('params').textContent ?? '')
  expect(params.has('file')).toBe(false)
  expect(params.get('keep')).toBe('1')
})

test('a ?message= seek is cleared from the address once the message is found', async () => {
  const fetchMock = stubRoom([makeJob({ id: 'job-activity', title: 'Activity feed' })])
  const fallback = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (input, init) => {
    const parsed = new URL(String(input), 'http://x')
    if (parsed.pathname === '/api/rooms/room-1/messages' && (init?.method ?? 'GET') === 'GET')
      return jsonResponse({
        asOfSeq: 1,
        items: [
          makeMessage({
            id: 'message-seek',
            jobId: 'job-activity',
            parts: [{ kind: 'text', text: 'Find me.' }],
          }),
        ],
        nextCursor: null,
        jobId: parsed.searchParams.get('jobId'),
      })
    return fallback(input, init)
  })
  renderInRoom(
    <>
      <BoldTeamRoom agents={agents} />
      <ParamsProbe />
    </>,
    ['/b?job=job-activity&message=message-seek'],
  )
  expect(await screen.findByText('Find me.')).toBeDefined()
  await waitFor(() => expect(screen.getByTestId('params').textContent).not.toContain('message='))
  expect(screen.getByTestId('params').textContent).toContain('job=job-activity')
})

test('on a phone, opening a chat moves focus to the chat title', async () => {
  stubRoom([makeJob({ id: 'job-1', title: 'Activity feed' })], { older: true })
  renderInRoom(<BoldTeamRoom agents={agents} phone />, ['/b?room=room-old'])
  await screen.findByRole('heading', { level: 1, name: '#activity-feed' })
  await waitFor(() => {
    const title = document.querySelector('[data-phone-chat-title]')
    expect(title).not.toBeNull()
    expect(document.activeElement).toBe(title)
  })
})

/** Holds the chat's jobs back, so the title's focus comes after what the person has done; `release` lets them in. */
function stubLateJobs() {
  const fetchMock = stubRoom([makeJob({ id: 'job-1', title: 'Activity feed' })], { older: true })
  const fallback = fetchMock.getMockImplementation()!
  let release = () => undefined as void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input).startsWith('/api/rooms/room-old/jobs')) await held
    return fallback(input, init)
  })
  return () => release()
}
const frames = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done, 20))
  })

test('on a phone, a chat that finishes loading late leaves an open menu and its older chats open', async () => {
  const release = stubLateJobs()
  renderInRoom(<BoldTeamRoom agents={agents} phone />, ['/b?room=room-old'])
  await screen.findByRole('heading', { level: 1, name: '#activity-feed' })
  await openOtherRooms()
  const list = screen.getByRole('listbox', { name: 'Rooms and chats elsewhere' })
  await waitFor(() => expect(list.contains(document.activeElement)).toBe(true))
  release()
  await frames()
  expect(screen.getByRole('listbox', { name: 'Rooms and chats elsewhere' })).toBe(list)
  expect(list.contains(document.activeElement)).toBe(true)
})

test('on a phone, a chat that finishes loading late leaves the focus in the empty field the person tapped', async () => {
  const release = stubLateJobs()
  renderInRoom(<BoldTeamRoom agents={agents} phone />, ['/b?room=room-old'])
  await screen.findByRole('heading', { level: 1, name: '#activity-feed' })
  // The page has drawn itself before a person can tap anything.
  await frames()
  const field = document.body.appendChild(document.createElement('textarea'))
  field.focus()
  release()
  await frames()
  expect(document.activeElement).toBe(field)
  field.remove()
})

test('on a phone, a chat that finishes loading late leaves the focus on the button the person went to', async () => {
  const release = stubLateJobs()
  renderInRoom(<BoldTeamRoom agents={agents} phone />, ['/b?room=room-old'])
  await screen.findByRole('heading', { level: 1, name: '#activity-feed' })
  await frames()
  const button = screen.getByRole('button', { name: 'Room menu' })
  button.focus()
  release()
  await frames()
  expect(document.activeElement).toBe(button)
})

test('on a phone, a chat opened by hand takes the focus from the button that opened it, however late it loads', async () => {
  const release = stubLateJobs()
  let go: ReturnType<typeof useNavigate>
  function Way() {
    go = useNavigate()
    return <BoldTeamRoom agents={agents} phone />
  }
  renderInRoom(<Way />, ['/b'])
  await waitFor(() =>
    expect(document.activeElement?.hasAttribute('data-phone-chat-title')).toBe(true),
  )
  const button = screen.getByRole('button', { name: 'Room menu' })
  button.focus()
  await act(async () => go('/b?room=room-old'))
  await screen.findByRole('heading', { level: 1, name: '#activity-feed' })
  await frames()
  expect(document.activeElement).toBe(button)
  release()
  await waitFor(() =>
    expect(document.activeElement?.hasAttribute('data-phone-chat-title')).toBe(true),
  )
})

test('a person is busy with a menu open or words in a field, and not with an empty one', () => {
  const show = (html: string) => {
    document.body.innerHTML = html
    document.querySelector<HTMLElement>('input, textarea, button')?.focus()
    return isPersonBusy()
  }
  for (const role of ['menu', 'listbox']) expect(show(`<div role="${role}"></div>`)).toBe(true)
  for (const words of ['a', ' ', 'half a thought']) {
    expect(show(`<textarea>${words}</textarea>`)).toBe(true)
    expect(show(`<input value="${words}" />`)).toBe(true)
  }
  for (const idle of ['', '<textarea></textarea>', '<input />', '<button>Go</button>'])
    expect(show(idle)).toBe(false)
  document.body.innerHTML = ''
})
