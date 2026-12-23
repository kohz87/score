import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { disposers, open, shellState } from './BoldShell-helpers.tsx'
import { fullTopic, plainTopic, runTopic } from './BoldShell-run-fixtures.ts'

// 3.25.0: Files and results. RT.U1-5: in the panel's Results tab. RT.U1-12: a file opens in the panel, beside the chat.
const madeAt = (minute: number) => `2026-10-24T10:${String(minute).padStart(2, '0')}:00.000Z`
const filesResults = (count: number) => ({
  asOfSeq: 2,
  items: [
    {
      kind: 'change',
      id: 'change:job-plain',
      title: 'Plain',
      authors: ['builder'],
      state: 'working',
      whatChanged: [],
      files: Array.from({ length: count }, (_, index) => ({
        path: `api/file-${index + 1}.py`,
        added: 1,
        removed: 0,
        by: ['builder'],
      })),
      at: madeAt(10),
    },
    {
      kind: 'draft',
      id: 'draft-notes',
      agentId: 'designer',
      title: 'Release notes',
      target: { kind: 'workspace', path: 'docs/notes.md' },
      at: madeAt(20),
    },
  ],
  screens: [
    {
      agentId: 'builder',
      seq: 3,
      surface: 'terminal',
      caption: 'Ran the tests',
      live: false,
      at: madeAt(30),
    },
  ],
})
const filesWorkbench = {
  asOfSeq: 2,
  files: [
    {
      path: 'api/file-1.py',
      language: 'python',
      exact: false,
      lines: [{ n: 1, text: 'PAGE_SIZE = 50', by: 'builder' }],
      cursors: [],
      comments: [],
      editedBy: ['builder'],
      lastEditAt: madeAt(10),
    },
  ],
  looseComments: [],
  drafts: [
    {
      kind: 'draft',
      id: 'draft-notes',
      agentId: 'designer',
      title: 'Release notes',
      target: { kind: 'workspace', path: 'docs/notes.md' },
      at: madeAt(20),
    },
  ],
  screens: [],
}
const openWithFiles = (path: string, count = 2) => {
  shellState.resultsFixture = filesResults(count)
  shellState.workbenchFixture = filesWorkbench
  shellState.runJobs = [{ ...fullTopic(plainTopic as unknown as typeof runTopic), recipe: null }]
  return open(path, [plainTopic])
}

test('Results lists what the current topic made: icon, name, who made it, newest first', async () => {
  openWithFiles('/b?job=job-plain')
  const section = await screen.findByTestId('files-results')
  const rows = await within(section).findAllByRole('link')
  expect(rows.map((row) => row.getAttribute('data-files-row'))).toEqual([
    'screen:builder',
    'draft:draft-notes',
    'code:api/file-1.py',
    'code:api/file-2.py',
  ])
  expect(rows[0]!.textContent).toContain('builder’s screen')
  expect(rows[1]!.textContent).toContain('Release notes')
  expect(rows[1]!.textContent).toContain('designer')
  expect(rows[2]!.textContent).toContain('file-1.py')
  expect(rows[2]!.textContent).toContain('builder')
  expect(within(section).queryByRole('button', { name: /Show all/ })).toBeNull()
})

test('Results says so quietly when nothing was made in the job', async () => {
  shellState.runJobs = [{ ...fullTopic(plainTopic as unknown as typeof runTopic), recipe: null }]
  open('/b?job=job-plain', [plainTopic])
  const section = await screen.findByTestId('files-results')
  expect(await within(section).findByText('Nothing made in this chat yet')).toBeDefined()
  expect(within(section).queryByRole('link')).toBeNull()
})

test('more than six rows fold behind Show all (N)', async () => {
  openWithFiles('/b?job=job-plain', 8)
  const section = await screen.findByTestId('files-results')
  await within(section).findAllByRole('link')
  expect(within(section).getAllByRole('link')).toHaveLength(6)
  fireEvent.click(within(section).getByRole('button', { name: 'Show all (10)' }))
  expect(within(section).getAllByRole('link')).toHaveLength(10)
  fireEvent.click(within(section).getByRole('button', { name: 'Show fewer' }))
  expect(within(section).getAllByRole('link')).toHaveLength(6)
})

const file = () => screen.queryByTestId('panel-file')
const findFile = () => screen.findByTestId('panel-file')
const picked = () => screen.getByRole('tab', { selected: true }).textContent
const column = () => document.querySelector<HTMLElement>('.roomcol')!
const waitingCard = () => {
  const card = document.createElement('div')
  card.setAttribute('data-pin-key', 'approval:a1')
  card.tabIndex = -1
  card.getBoundingClientRect = () => ({ top: 10, bottom: 60, height: 50 }) as DOMRect
  document.getElementById('bold-room-stream')!.appendChild(card)
  return card
}

test('a file opens in the panel’s own tab beside a chat that stays in use', async () => {
  const router = openWithFiles('/b?job=job-plain')
  const section = await screen.findByTestId('files-results')
  fireEvent.click(await within(section).findByRole('link', { name: /Release notes/ }))
  const open = await findFile()
  expect(open.closest('#bold-side-panel')).not.toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(router.state.location.search).toContain('work=draft')
  expect(router.state.location.search).toContain('job=job-plain')
  expect(await within(open).findByRole('heading', { name: 'Release notes' })).toBeDefined()
  expect(picked()).toBe('File')
  expect(column().hasAttribute('inert')).toBe(false)
  for (const child of column().children) expect(child.hasAttribute('inert')).toBe(false)
  // The card is in sight beside the file: no cue.
  waitingCard()
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  expect(screen.queryByText(/needs? you · Back/)).toBeNull()
})

test('the way back, by button and by Escape in the file, returns focus to the row', async () => {
  const router = openWithFiles('/b?job=job-plain')
  for (const leave of ['button', 'escape']) {
    fireEvent.click(await screen.findByRole('link', { name: /Release notes/ }))
    const back = await screen.findByRole('button', { name: 'All results' })
    await waitFor(() => expect(document.activeElement).toBe(back))
    if (leave === 'button') fireEvent.click(back)
    else fireEvent.keyDown(back, { key: 'Escape' })
    await waitFor(() => expect(file()).toBeNull())
    expect(router.state.location.search).not.toContain('work=')
    expect(picked()).toBe('Results')
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-files-row')).toBe('draft:draft-notes'),
    )
  }
})

test('Escape pressed in the chat leaves the open file alone', async () => {
  openWithFiles('/b?job=job-plain&work=draft')
  await findFile()
  fireEvent.keyDown(await screen.findByRole('combobox', { name: /^Message/ }), { key: 'Escape' })
  expect(file()).not.toBeNull()
})

test('another tab keeps the file; pressing its row again shows it once more', async () => {
  const router = openWithFiles('/b?job=job-plain')
  fireEvent.click(await screen.findByRole('link', { name: /Release notes/ }))
  await findFile()
  const search = router.state.location.search
  fireEvent.click(screen.getByRole('tab', { name: 'Results' }))
  expect(file()).toBeNull()
  expect(screen.getByRole('tab', { name: 'File' })).toBeDefined()
  fireEvent.click(await screen.findByRole('link', { name: /Release notes/ }))
  expect(await findFile()).toBeDefined()
  expect(router.state.location.search).toBe(search)
})

test('on a phone the file fills the sheet; its bar counts the waiting card and leads back to it', async () => {
  shellState.phone = true
  const router = openWithFiles('/b?job=job-plain')
  fireEvent.click(await screen.findByRole('button', { name: 'Results' }))
  const panel = await screen.findByRole('complementary', { name: 'Side panel' })
  fireEvent.click(await within(panel).findByRole('link', { name: /Release notes/ }))
  const open = await findFile()
  expect(within(open).queryByText(/needs? you · Back/)).toBeNull()
  const card = waitingCard()
  const cue = await within(open).findByRole('button', { name: '1 needs you · Back to the chat' })
  expect(cue.getAttribute('data-protected')).not.toBeNull()
  fireEvent.click(cue)
  await waitFor(() =>
    expect(screen.queryByRole('complementary', { name: 'Side panel' })).toBeNull(),
  )
  expect(file()).toBeNull()
  expect(router.state.location.search).not.toContain('work=')
  await waitFor(() => expect(document.activeElement).toBe(card))
})

test('on a phone an address with a file opens the sheet on it; Escape goes to the list, then to the chat', async () => {
  shellState.phone = true
  openWithFiles('/b?job=job-plain&work=draft')
  await findFile()
  const panel = screen.getByRole('complementary', { name: 'Side panel' })
  expect(panel.getAttribute('aria-modal')).toBe('true')
  fireEvent.keyDown(document.body, { key: 'Escape' })
  await waitFor(() => expect(file()).toBeNull())
  expect(within(panel).getByTestId('files-results')).toBeDefined()
  fireEvent.keyDown(document.body, { key: 'Escape' })
  await waitFor(() =>
    expect(screen.queryByRole('complementary', { name: 'Side panel' })).toBeNull(),
  )
})

test('?work=draft and ?work=code&file= open on that item', async () => {
  openWithFiles('/b?job=job-plain&work=code&file=api%2Ffile-1.py')
  const open = await findFile()
  expect(await within(open).findByRole('heading', { name: 'api/file-1.py' })).toBeDefined()
  expect(open.textContent).toContain('PAGE_SIZE')
  expect(picked()).toBe('File')
  cleanup()
  disposers.splice(0).forEach((dispose) => dispose())
  openWithFiles('/b?job=job-plain&work=draft')
  expect(
    await within(await findFile()).findByRole('heading', { name: 'Release notes' }),
  ).toBeDefined()
})

test('?work=results opens Results at Files and results, with no file open', async () => {
  openWithFiles('/b?job=job-plain&work=results')
  await screen.findByTestId('files-results')
  expect(file()).toBeNull()
  expect(screen.queryByRole('tab', { name: 'File' })).toBeNull()
  expect(picked()).toBe('Results')
  expect(screen.getByRole('heading', { name: 'Files and results' })).toBeDefined()
})

test('a one-to-one has the same Files and results in its Results', async () => {
  shellState.resultsFixture = filesResults(1)
  shellState.workbenchFixture = filesWorkbench
  open('/b?with=builder&chat=chat-1')
  const section = await screen.findByTestId('files-results')
  expect(within(section).getByRole('heading', { name: 'Files and results' })).toBeDefined()
})
