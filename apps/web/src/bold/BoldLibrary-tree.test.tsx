import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { libraryState, mount, notes, pageWidth, phone, treeRow } from './BoldLibrary-helpers.tsx'

const names = () =>
  screen.getAllByRole('treeitem').map((row) => row.getAttribute('aria-label')!.split(',')[0])
const press = (key: string, more = {}) =>
  fireEvent.keyDown(document.activeElement!, { key, ...more })
const at = () => document.activeElement?.getAttribute('data-path')
/** What the page sent to that address. */
const sent = (path: string) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([url]) => String(url).endsWith(path))
    .map(([, init]) => JSON.parse(String(init?.body)) as unknown)
const nested = () => {
  libraryState.folders = ['Decisions', 'Guides', 'Guides/Design']
  libraryState.entries = [
    ...notes,
    { ...notes[1]!, path: 'Guides/Design/Colours.md', title: 'Colours' },
  ]
}

test('the keys of a tree: arrows walk, open and close; Home, End and letters jump; one row is in the Tab order', async () => {
  nested()
  mount()
  const first = await treeRow('Decisions, 2 inside')
  await treeRow('Event cursors')
  const stops = () => screen.getAllByRole('treeitem').filter((row) => row.tabIndex === 0)
  expect(stops().map((row) => row.dataset.path)).toEqual(['Decisions/Event cursors.md'])
  expect(first.getAttribute('aria-expanded')).toBe('true')
  first.focus()
  press('ArrowRight')
  expect(at()).toBe('Decisions/Event cursors.md')
  press('ArrowLeft')
  expect(at()).toBe('Decisions')
  press('ArrowLeft')
  expect(names()).toEqual(['Decisions', 'Guides'])
  press('ArrowDown')
  expect(at()).toBe('Guides')
  press('ArrowRight')
  expect(names()).toEqual(['Decisions', 'Guides', 'Design'])
  press('ArrowRight')
  press('Enter')
  expect(names()).toEqual(['Decisions', 'Guides', 'Design', 'Colours'])
  expect((await treeRow('Colours')).getAttribute('aria-level')).toBe('3')
  press('End')
  expect(at()).toBe('Guides/Design/Colours.md')
  press('Home')
  expect(at()).toBe('Decisions')
  press('g')
  expect(at()).toBe('Guides')
  expect(stops().map((row) => row.dataset.path)).toEqual(['Guides'])
  press('End')
  press('Enter')
  expect(await screen.findByLabelText('Contents of Guides/Design/Colours.md')).toBeDefined()
})

test('open folders are remembered in this browser', async () => {
  nested()
  mount()
  fireEvent.click(await treeRow('Guides, 1 inside'))
  expect(names()).toContain('Design')
  expect(JSON.parse(localStorage.getItem('score.knowledge.open')!)).toEqual(['Decisions', 'Guides'])
})

test('F2 on a row and the menu key on a folder do by keyboard what the menu does', async () => {
  mount()
  ;(await treeRow('Source')).focus()
  press('F2')
  expect(await screen.findByRole('dialog', { name: /Rename or move/ })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  ;(await treeRow('Decisions, 2 inside')).focus()
  press('F10', { shiftKey: true })
  expect(await screen.findByRole('menu', { name: 'Decisions actions' })).toBeDefined()
})

test('a note dragged onto a folder moves there with its links, stays open, and never lands where it is', async () => {
  nested()
  mount()
  const dataTransfer = { types: ['text/plain'], setData: () => undefined }
  const row = await treeRow('Event cursors')
  fireEvent.dragStart(row, { dataTransfer })
  // Over its own folder there is nothing to drop.
  expect(fireEvent.dragOver(await treeRow('Decisions, 2 inside'), { dataTransfer })).toBe(true)
  const target = await treeRow('Guides, 1 inside')
  expect(fireEvent.dragOver(target, { dataTransfer })).toBe(false)
  expect(target.className).toContain('is-drop')
  fireEvent.drop(target, { dataTransfer })
  expect(await screen.findByText(/Moved to Guides\/Event cursors\.md/)).toBeDefined()
  expect(sent('/api/knowledge/move')).toEqual([
    { from: 'Decisions/Event cursors.md', to: 'Guides/Event cursors.md', updateLinks: true },
  ])
  expect(await screen.findByLabelText('Contents of Guides/Event cursors.md')).toBeDefined()
  expect((await treeRow('Event cursors')).getAttribute('aria-selected')).toBe('true')
})

test('a folder is never dropped into itself', async () => {
  nested()
  mount()
  fireEvent.click(await treeRow('Guides, 1 inside'))
  const dataTransfer = { types: ['text/plain'], setData: () => undefined }
  fireEvent.dragStart(await treeRow('Guides, 1 inside'), { dataTransfer })
  const inside = await treeRow('Design, 1 inside')
  expect(fireEvent.dragOver(inside, { dataTransfer })).toBe(true)
  fireEvent.drop(inside, { dataTransfer })
  expect(sent('/api/knowledge/folders/move')).toEqual([])
})

test('the property Folder moves the note; Agents may sets the right; a tag is written by its rule', async () => {
  nested()
  pageWidth(1300)
  mount()
  const card = (await screen.findByRole('heading', { name: 'Properties' })).closest('section')!
  fireEvent.change(within(card).getByLabelText('Agents may'), { target: { value: 'none' } })
  await waitFor(() =>
    expect(sent('/api/knowledge/access')).toEqual([
      { path: 'Decisions/Event cursors.md', access: 'none' },
    ]),
  )
  const field = within(card).getByLabelText('Tags')
  fireEvent.change(field, { target: { value: '!!' } })
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(within(card).getByRole('alert').textContent).toMatch(/needs a letter or a number/)
  fireEvent.change(field, { target: { value: '#Über Uns' } })
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(await within(card).findByRole('button', { name: 'Remove tag über-uns' })).toBeDefined()
  fireEvent.click(within(card).getByRole('button', { name: 'Remove tag stream' }))
  await waitFor(() =>
    expect(within(card).queryByRole('button', { name: 'Remove tag stream' })).toBeNull(),
  )
  expect(sent('/api/knowledge/tags')).toEqual([
    { path: 'Decisions/Event cursors.md', add: ['über-uns'] },
    { path: 'Decisions/Event cursors.md', remove: ['stream'] },
  ])
  fireEvent.change(within(card).getByLabelText('Folder'), { target: { value: 'Guides/Design' } })
  expect(await screen.findByLabelText('Contents of Guides/Design/Event cursors.md')).toBeDefined()
})

test('one press on a tag shows its notes from all folders with their path, and typing takes it away again', async () => {
  nested()
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '#plan, 2 notes' }))
  const list = screen.getByRole('region', { name: 'Notes with #plan' })
  expect(
    within(list)
      .getAllByRole('button')
      .map((row) => row.textContent),
  ).toEqual(['Show folders', 'ColoursGuides / Design', 'SourceDecisions'])
  fireEvent.click(within(list).getByRole('button', { name: /Colours/ }))
  expect(await screen.findByLabelText('Contents of Guides/Design/Colours.md')).toBeDefined()
  expect(screen.getByRole('region', { name: 'Notes with #plan' })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Show folders' }))
  expect(screen.getByRole('tree')).toBeDefined()
})

test('on a phone the properties are a sheet, and a tag in it leads back to the list of its notes', async () => {
  phone()
  mount('Decisions/Source.md')
  fireEvent.click(await screen.findByRole('button', { name: 'Properties' }))
  const sheet = await screen.findByRole('dialog', { name: 'Properties' })
  fireEvent.click(within(sheet).getByRole('button', { name: 'Show the notes with #plan' }))
  expect(await screen.findByRole('region', { name: 'Notes with #plan' })).toBeDefined()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByLabelText('Contents of Decisions/Source.md')).toBeNull()
})
