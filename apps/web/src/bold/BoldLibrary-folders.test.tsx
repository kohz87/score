import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { libraryState, mount, phone } from './BoldLibrary-helpers.tsx'

const chips = () => screen.findByRole('group', { name: 'Folders' })
const chip = async (name: string) => within(await chips()).findByRole('button', { name })
const rows = () => [...document.querySelectorAll<HTMLElement>('.bold-knowledge-row')]
/** The path a new note would start with now. */
async function newNotePath() {
  fireEvent.click(screen.getByRole('button', { name: 'New note' }))
  const input = (await screen.findByLabelText('Path in Knowledge')) as HTMLInputElement
  const { value } = input
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  return value
}
async function listMenu(item: string | RegExp) {
  fireEvent.click(await screen.findByRole('button', { name: 'More for Knowledge' }))
  fireEvent.click(screen.getByRole('menuitem', { name: item }))
}

test('3.22.0: on the phone Knowledge page the Files view is shown full width, with Back to the notes', async () => {
  phone()
  mount()
  await listMenu('Files and folders')
  expect(await screen.findByRole('heading', { name: 'Files' })).toBeDefined()
  expect(screen.queryByRole('navigation', { name: 'Library notes' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /Back to the notes/ }))
  expect(await screen.findByRole('navigation', { name: 'Library notes' })).toBeDefined()
  expect(screen.queryByRole('heading', { name: 'Files' })).toBeNull()
})

test('the chips show empty and nested folders, narrow the list, and New note starts in the picked folder', async () => {
  libraryState.folders = ['Decisions', 'Decisions/Archive', 'Empty']
  mount()
  await waitFor(() => expect(rows()).toHaveLength(2))
  // The folders inside one show once it is chosen, so the first look is one short row.
  expect(within(await chips()).queryByRole('button', { name: 'Archive' })).toBeNull()
  fireEvent.click(await chip('Decisions'))
  expect((await chip('Decisions')).getAttribute('aria-pressed')).toBe('true')
  expect(rows()).toHaveLength(2)
  fireEvent.click(await chip('Archive'))
  expect(rows()).toHaveLength(0)
  expect(screen.getByText('Nothing in here yet.')).toBeDefined()
  expect(await newNotePath()).toBe('Decisions/Archive/')
  fireEvent.click(await chip('Empty'))
  expect(await newNotePath()).toBe('Empty/')
})

test('All goes back to the top level, and a folder that disappears is unpicked', async () => {
  libraryState.folders = ['Decisions', 'Empty']
  mount()
  fireEvent.click(await chip('Empty'))
  expect(rows()).toHaveLength(0)
  fireEvent.click(await chip('All'))
  expect(await newNotePath()).toBe('')
  fireEvent.click(await chip('Empty'))
  libraryState.folders = ['Decisions']
  await act(async () => {
    await libraryState.client!.invalidateQueries()
  })
  await waitFor(async () =>
    expect(within(await chips()).queryByRole('button', { name: 'Empty' })).toBeNull(),
  )
  // Everything shows again: the list is never narrowed to a folder that no chip names.
  expect((await chip('All')).getAttribute('aria-pressed')).toBe('true')
  expect(rows()).toHaveLength(2)
  expect(await newNotePath()).toBe('')
})

test('a note opened from Search shows in the list even when another folder was chosen', async () => {
  libraryState.folders = ['Decisions', 'Empty']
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
  fireEvent.click(await chip('Empty'))
  expect(rows()).toHaveLength(0)
  fireEvent.change(screen.getByPlaceholderText('Search knowledge'), { target: { value: 'source' } })
  const results = await screen.findByRole('region', { name: 'Search results' })
  fireEvent.click(await within(results).findByRole('button', { name: /Source/ }))
  await waitFor(() =>
    expect(document.querySelector('.bold-knowledge-row.is-on')?.getAttribute('data-path')).toBe(
      'Decisions/Source.md',
    ),
  )
  expect((await chip('All')).getAttribute('aria-pressed')).toBe('true')
})

test('New folder from the list creates the folder, picks it and stays on the notes', async () => {
  mount()
  await listMenu('New folder…')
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
  await screen.findByText(/Moved the folder to Archive\/Decisions; links updated in 1 notes/)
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
  expect(deleteDialog.textContent).toMatch(/Everything in it goes too: \d+ notes?/)
  fireEvent.click(within(deleteDialog).getByRole('button', { name: 'Delete folder and contents' }))
  await screen.findByText('Deleted the folder Decisions.')
  expect(
    vi
      .mocked(fetch)
      .mock.calls.some(
        ([url, init]) =>
          String(url).includes('/api/knowledge/folders/Decisions?contents=1') &&
          init?.method === 'DELETE',
      ),
  ).toBe(true)
})

test('3.27.1: the Knowledge page no longer lists who can read it', async () => {
  mount()
  await chips()
  expect(screen.queryByText('Who can read it')).toBeNull()
  expect(screen.queryByRole('region', { name: 'Who can read it' })).toBeNull()
})

test('3.27.1: New folder creates inside the chosen folder; the notes themselves carry no folder buttons', async () => {
  mount()
  fireEvent.click(await chip('Decisions'))
  const nav = screen.getByRole('navigation', { name: 'Library notes' })
  for (const name of [/New folder/, /Rename folder/, /Delete folder/])
    expect(within(nav).queryByRole('button', { name })).toBeNull()
  await listMenu('New folder in Decisions…')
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

test('3.27.1: a folder’s ⋯ menu reaches Rename, Move and Delete, and is a real menu', async () => {
  mount()
  const rail = await chips()
  // Only a real folder has one, once it is the chosen one.
  expect(within(rail).queryByRole('button', { name: /^Folder actions for/ })).toBeNull()
  fireEvent.click(await chip('Decisions'))
  expect(await within(rail).findAllByRole('button', { name: /^Folder actions for/ })).toHaveLength(
    1,
  )
  const trigger = within(rail).getByRole('button', { name: 'Folder actions for Decisions' })
  fireEvent.click(trigger)
  const menu = await screen.findByRole('menu', { name: 'Decisions actions' })
  const items = within(menu).getAllByRole('menuitem')
  expect(items.map((item) => item.textContent)).toEqual(['Rename…', 'Move to…', 'Delete…'])
  await waitFor(() => expect(document.activeElement).toBe(items[0]))
  // Arrows move, wrapping; Escape closes and returns focus to the ⋯.
  fireEvent.keyDown(menu, { key: 'ArrowDown' })
  expect(document.activeElement).toBe(items[1])
  fireEvent.keyDown(menu, { key: 'ArrowUp' })
  fireEvent.keyDown(menu, { key: 'ArrowUp' })
  expect(document.activeElement).toBe(items[2])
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
    within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Delete…' }),
  )
  expect(await screen.findByRole('dialog', { name: 'Delete the folder Decisions?' })).toBeDefined()
})

test('3.27.1 review: a tap on the menu’s scrim closes it without reaching what lies beneath', async () => {
  mount()
  const rail = await chips()
  fireEvent.click(await chip('Decisions'))
  const trigger = await within(rail).findByRole('button', { name: 'Folder actions for Decisions' })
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
