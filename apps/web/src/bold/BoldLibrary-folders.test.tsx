import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { libraryState, mount, phone, treeRow } from './BoldLibrary-helpers.tsx'

const rows = () =>
  screen.getAllByRole('treeitem').map((row) => row.getAttribute('aria-label')!.split(',')[0])
/** The path a new note would start with now. */
async function newNotePath() {
  fireEvent.click(screen.getByRole('button', { name: /^New note/ }))
  const input = (await screen.findByLabelText('Path in Knowledge')) as HTMLInputElement
  const { value } = input
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  return value
}
const newFolder = () => fireEvent.click(screen.getByRole('button', { name: /^New folder/ }))
async function listMenu(item: string | RegExp) {
  fireEvent.click(await screen.findByRole('button', { name: 'More for Knowledge' }))
  fireEvent.click(screen.getByRole('menuitem', { name: item }))
}

test('3.22.0: on the phone Knowledge page the Files view is shown full width, with ‹ Files back to the tree', async () => {
  phone()
  mount()
  await listMenu('Files and folders')
  expect(await screen.findByRole('heading', { name: 'Files' })).toBeDefined()
  expect(screen.queryByRole('navigation', { name: 'Library notes' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '‹ Files' }))
  expect(await screen.findByRole('navigation', { name: 'Library notes' })).toBeDefined()
  expect(screen.queryByRole('heading', { name: 'Files' })).toBeNull()
})

test('the tree shows empty and nested folders, and New note starts in the chosen folder', async () => {
  libraryState.folders = ['Decisions', 'Decisions/Archive', 'Empty']
  mount()
  // The open note is in sight, so its folder is open; the others wait to be opened.
  await treeRow('Source')
  expect(rows()).toEqual(['Decisions', 'Archive', 'Event cursors', 'Source', 'Empty'])
  expect(await newNotePath()).toBe('Decisions/')
  fireEvent.click(await treeRow('Archive, 0 inside'))
  expect(await newNotePath()).toBe('Decisions/Archive/')
  fireEvent.click(await treeRow('Empty, 0 inside'))
  expect(await newNotePath()).toBe('Empty/')
  fireEvent.click(await treeRow('Decisions, 2 inside'))
  expect(rows()).toEqual(['Decisions', 'Empty'])
})

test('a folder that disappears is no longer the chosen one', async () => {
  libraryState.folders = ['Decisions', 'Empty']
  mount()
  fireEvent.click(await treeRow('Empty, 0 inside'))
  expect(await newNotePath()).toBe('Empty/')
  libraryState.folders = ['Decisions']
  await act(async () => {
    await libraryState.client!.invalidateQueries()
  })
  await waitFor(() => expect(rows()).not.toContain('Empty'))
  expect(await newNotePath()).toBe('Decisions/')
})

test('a note opened from Search is in sight in the tree even when its folder was closed', async () => {
  libraryState.searchItems = [
    {
      path: 'Decisions/Source.md',
      title: 'Source',
      snippet: '[[Source]]',
      kind: 'note',
      type: null,
    },
  ]
  mount()
  await treeRow('Source')
  fireEvent.click(await treeRow('Decisions, 2 inside'))
  expect(rows()).toEqual(['Decisions'])
  fireEvent.change(screen.getByPlaceholderText('Search notes and tags'), {
    target: { value: 'source' },
  })
  const results = await screen.findByRole('region', { name: 'Search results' })
  fireEvent.click(await within(results).findByRole('button', { name: /Source/ }))
  expect((await treeRow('Source')).getAttribute('aria-selected')).toBe('true')
})

test('New folder from the list creates the folder and stays on the notes', async () => {
  libraryState.entries = []
  mount()
  await treeRow('Decisions, 0 inside')
  newFolder()
  const input = (await screen.findByLabelText('Folder path')) as HTMLInputElement
  expect(input.value).toBe('')
  fireEvent.change(input, { target: { value: 'Plans' } })
  fireEvent.submit(input.closest('form')!)
  await waitFor(() =>
    expect(
      vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/api/knowledge/folders')),
    ).toBe(true),
  )
  expect(screen.queryByRole('heading', { name: 'Files' })).toBeNull()
})

test('3.14.5: a folder with notes in it can be renamed and deleted from Files', async () => {
  mount()
  await listMenu('Files and folders')
  const files = await screen.findByRole('region', { name: 'Files in this folder' })
  // Rename: the whole folder moves, with links updated.
  fireEvent.click(within(files).getByRole('button', { name: 'Rename Decisions' }))
  const moveDialog = await screen.findByRole('dialog', {
    name: /Rename or move the folder Decisions/,
  })
  fireEvent.change(within(moveDialog).getByLabelText('New folder path'), {
    target: { value: 'Archive/Decisions' },
  })
  fireEvent.click(within(moveDialog).getByRole('button', { name: 'Move folder' }))
  await screen.findByText(/Moved the folder to Archive\/Decisions; links updated in 1 note\./)
  const moved = vi
    .mocked(fetch)
    .mock.calls.find(([url]) => String(url).includes('/api/knowledge/folders/move'))!
  expect(JSON.parse(String(moved[1]!.body))).toEqual({
    from: 'Decisions',
    to: 'Archive/Decisions',
    updateLinks: true,
  })
  // Delete: the folder has notes in it, so it asks first and says what goes with it.
  fireEvent.click(within(files).getByRole('button', { name: 'Delete Decisions' }))
  const deleteDialog = await screen.findByRole('dialog', { name: 'Delete the folder Decisions?' })
  expect(deleteDialog.textContent).toContain('Its 2 notes move to the Inbox')
  fireEvent.click(
    within(deleteDialog).getByRole('button', { name: 'Delete folder, keep the notes' }),
  )
  // One of them couldn't go: the page says which, and why.
  await screen.findByText(
    /Moved 1 to Inbox; 1 stayed in Decisions \(Decisions\/Source\.md: it is being written\)/,
  )
  expect(
    vi
      .mocked(fetch)
      .mock.calls.some(
        ([url, init]) =>
          String(url).includes('/api/knowledge/folders/Decisions?to=inbox') &&
          init?.method === 'DELETE',
      ),
  ).toBe(true)
})

test('while a folder goes to the Inbox the open note isn’t called gone; a note that really went is', async () => {
  mount('Decisions/Event cursors.md')
  await screen.findByLabelText('Contents of Decisions/Event cursors.md')
  const answer = vi.mocked(fetch).getMockImplementation()!
  let done = () => {}
  const held = new Promise<void>((resolve) => (done = resolve))
  // The notes are moved already, the rest of the work goes on.
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const response = await answer(input, init)
    if (init?.method === 'DELETE' && String(input).includes('/folders/')) await held
    return response
  })
  const gone = () => screen.queryByText(/no longer there/)
  const refused = async () => {
    const key = ['knowledge', 'note', 'Decisions/Event cursors.md']
    await waitFor(() => expect(libraryState.client!.getQueryState(key)?.status).toBe('error'))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  }
  fireEvent.click(await screen.findByRole('button', { name: 'Folder actions for Decisions' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: /^Delete, and move its 2 notes/ }))
  const dialog = await screen.findByRole('dialog', { name: 'Delete the folder Decisions?' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete folder, keep the notes' }))
  await within(dialog).findByRole('button', { name: 'Deleting…' })
  // As the server's event about each moved note does.
  void libraryState.client!.invalidateQueries({ queryKey: ['knowledge', 'note'] })
  await refused()
  expect(gone()).toBeNull()
  done()
  expect(await screen.findByLabelText('Contents of Inbox/Event cursors.md')).toBeDefined()
  expect(gone()).toBeNull()
  // Somebody else deletes the open note.
  libraryState.entries = libraryState.entries.filter(({ path }) => !path.startsWith('Inbox/'))
  void libraryState.client!.invalidateQueries({ queryKey: ['knowledge', 'note'] })
  await waitFor(() => expect(gone()).not.toBeNull())
})

test('3.27.1: the Knowledge page no longer lists who can read it', async () => {
  mount()
  await treeRow('Source')
  expect(screen.queryByText('Who can read it')).toBeNull()
  expect(screen.queryByRole('region', { name: 'Who can read it' })).toBeNull()
})

test('3.27.1: New folder creates inside the chosen folder; renaming and deleting one are in its menu', async () => {
  mount()
  await treeRow('Source')
  const nav = screen.getByRole('navigation', { name: 'Library notes' })
  for (const name of [/Rename folder/, /Delete folder/])
    expect(within(nav).queryByRole('button', { name })).toBeNull()
  newFolder()
  const input = (await screen.findByLabelText('Folder path')) as HTMLInputElement
  expect(input.value).toBe('Decisions/')
  fireEvent.change(input, { target: { value: 'Decisions/Plans' } })
  fireEvent.submit(input.closest('form')!)
  await waitFor(() =>
    expect(
      vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/api/knowledge/folders')),
    ).toBe(true),
  )
})

test('3.27.1: a folder’s ⋯ menu reaches New, Rename, Move and Delete, and is a real menu', async () => {
  mount()
  await treeRow('Source')
  const trigger = screen.getByRole('button', { name: 'Folder actions for Decisions' })
  fireEvent.click(trigger)
  const menu = await screen.findByRole('menu', { name: 'Decisions actions' })
  const items = within(menu).getAllByRole('menuitem')
  expect(items.map((item) => item.textContent)).toEqual([
    'New note inside…',
    'New folder inside…',
    'Rename…',
    'Move to…',
    'Export…',
    'Delete, and move its 2 notes to Inbox…',
  ])
  await waitFor(() => expect(document.activeElement).toBe(items[0]))
  // Arrows move, wrapping; Escape closes and returns focus to the ⋯.
  fireEvent.keyDown(menu, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(items[1])
  fireEvent.keyDown(menu, { key: 'ArrowUp' })
  fireEvent.keyDown(menu, { key: 'ArrowUp' })
  expect(document.activeElement).toBe(items[5])
  fireEvent.keyDown(menu, { key: 'Home' })
  expect(document.activeElement).toBe(items[0])
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  // Rename and Move open the folder-move flow, Delete the confirm.
  for (const label of ['Rename…', 'Move to…']) {
    fireEvent.click(trigger)
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: label }))
    const dialog = await screen.findByRole('dialog', {
      name: /Rename or move the folder Decisions/,
    })
    fireEvent.click(within(dialog).getByRole('button', { name: /Cancel/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  }
  fireEvent.click(trigger)
  fireEvent.click(
    within(await screen.findByRole('menu')).getByRole('menuitem', { name: /^Delete, and move/ }),
  )
  expect(await screen.findByRole('dialog', { name: 'Delete the folder Decisions?' })).toBeDefined()
})

test('3.27.1 review: a tap on the menu’s scrim closes it without reaching what lies beneath', async () => {
  mount()
  await treeRow('Source')
  const trigger = screen.getByRole('button', { name: 'Folder actions for Decisions' })
  fireEvent.click(trigger)
  const menu = await screen.findByRole('menu', { name: 'Decisions actions' })
  const scrim = document.querySelector('.bold-knowledge-scrim')!
  // The scrim is part of the menu's own root, so its pointerdown is not an outside tap that would let the click through.
  fireEvent.pointerDown(scrim)
  expect(screen.getByRole('menu')).toBe(menu)
  fireEvent.click(scrim)
  expect(screen.queryByRole('menu')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  expect(screen.queryByRole('dialog')).toBeNull()
})
