import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { loadDraft, saveDraft } from '../../routes/chat/composer-model.ts'
import { FEED_PATH, FILES, sampleCode, TestCode, TestFolder } from './code-test-server.ts'
import { editor, openCode, openFile, shownText, typeAll } from './code-test-helpers.tsx'

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const at = `/b/code/${encodeURIComponent('project:score')}`
const button = (name: string | RegExp) => screen.findByRole('button', { name })
const press = async (name: string | RegExp) => fireEvent.click(await button(name))
// jsdom measures nothing, so the menu isn't placed and stays hidden there.
const inMenu = (name: string) => screen.getByText(name)
const writes = (code: TestCode) => code.calls.filter(({ what }) => what.startsWith('PUT'))

test('a folder is chosen, its files open from the tree, and a changed one says so', async () => {
  const { code } = sampleCode()
  const { router } = openCode(code)
  await press('Folder: builder')
  const list = screen.getByRole('listbox', { name: 'Folder' })
  expect(within(list).getAllByRole('option').map((one) => one.textContent)).toEqual(['builder', 'reviewer', 'score']) // prettier-ignore
  fireEvent.click(within(list).getByRole('option', { name: 'score' }))
  await waitFor(() => expect(router.state.location.pathname).toBe(at.replace('%3A', ':').replace(':', '%3A'))) // prettier-ignore
  await openFile(FEED_PATH)
  expect(shownText()).toBe(FILES[FEED_PATH])
  expect(screen.getByRole('treeitem', { name: 'feed.ts, changed' })).toBeTruthy()
  expect(await screen.findByText('is in this file', { exact: false })).toBeTruthy()
  expect(screen.getByText('line 6')).toBeTruthy()
  expect(window.localStorage.getItem('score.code.folder')).toBe('project:score')
}, 30_000)

test('a save goes to the folder and file it was typed for, with the etag that was loaded', async () => {
  const { code, score } = sampleCode()
  openCode(code, `${at}?path=package.json`)
  await screen.findByLabelText('Text of package.json', {}, { timeout: 10_000 })
  // It is always there, and quiet while there is nothing to save (RT.U4-13).
  expect((await button('Save')).hasAttribute('disabled')).toBe(true)
  typeAll('mine')
  expect(await screen.findByRole('tab', { name: 'package.json, not saved' })).toBeTruthy()
  // The same path in another folder is another file, and this text waits.
  await press('Folder: score')
  fireEvent.click(screen.getByRole('option', { name: 'builder' }))
  await openFile('package.json')
  expect(shownText()).toBe(FILES['package.json'])
  typeAll('of builder')
  await press('Save')
  await waitFor(() => expect(code.folders[0]!.files.get('package.json')).toBe('of builder'))
  expect(score.files.get('package.json')).toBe(FILES['package.json'])
  await press('Folder: builder')
  fireEvent.click(screen.getByRole('option', { name: 'score' }))
  await waitFor(() => expect(shownText()).toBe('mine'))
  await press('Save')
  await waitFor(() => expect(score.files.get('package.json')).toBe('mine'))
  expect(writes(code).map(({ what }) => what)).toEqual([
    'PUT /api/code/folders/agent:builder/file',
    'PUT /api/code/folders/project:score/file',
  ])
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)) // prettier-ignore
}, 30_000)

test('the file changes meanwhile: followed without changes, else the person chooses', async () => {
  const { code, score } = sampleCode()
  const { tell } = openCode(code, `${at}?path=${FEED_PATH}`)
  await screen.findByLabelText(`Text of ${FEED_PATH}`, {}, { timeout: 10_000 })
  const change = (text: string) => {
    score.files.set(FEED_PATH, text)
    tell('code.folder.changed', { folder: 'project:score' })
  }
  change('// one\nline two\n')
  await waitFor(() => expect(shownText()).toBe('// one\nline two\n'))
  expect(screen.queryByRole('alert')).toBeNull()

  typeAll('mine\n')
  change('theirs\n')
  // Said at once, not only when saving.
  expect(await screen.findByText('builder changed this file since you opened it.')).toBeTruthy()
  expect(shownText()).toBe('mine\n')
  expect((await button('Save')).hasAttribute('disabled')).toBe(true)
  await press('Compare')
  const both = screen.getByRole('region', { name: 'The two versions' })
  expect(both.textContent).toContain('on the disk: theirs')
  expect(both.textContent).toContain('yours: mine')
  await press('Keep mine')
  await waitFor(() => expect(score.files.get(FEED_PATH)).toBe('mine\n'))

  typeAll('mine again\n')
  change('theirs again\n')
  await press('Take theirs')
  expect(shownText()).toBe('theirs again\n')

  score.files.delete(FEED_PATH)
  tell('code.folder.changed', { folder: 'project:score' })
  expect(await screen.findByText(/gone from the disk/)).toBeTruthy()
  expect(shownText()).toBe('theirs again\n')
  await press('Save again as a new file')
  await waitFor(() => expect(score.files.get(FEED_PATH)).toBe('theirs again\n'))
}, 30_000)

test('closing asks, and the text is there again after another page and after loading anew', async () => {
  const { code, score } = sampleCode()
  const first = openCode(code, `${at}?path=CHANGELOG.md`)
  await screen.findByLabelText('Text of CHANGELOG.md', {}, { timeout: 10_000 })
  typeAll('not saved')
  await first.router.navigate('/b')
  await screen.findByText('Another page')
  await first.router.navigate('/b/code')
  await screen.findByLabelText('Text of CHANGELOG.md', {}, { timeout: 10_000 })
  expect(shownText()).toBe('not saved')
  window.dispatchEvent(new Event('pagehide'))
  first.unmount()
  // Another window's worth of state: only the storage of the tab is the same.
  openCode(code, '/b/code')
  await screen.findByLabelText('Text of CHANGELOG.md', {}, { timeout: 10_000 })
  expect(shownText()).toBe('not saved')
  await press('Close CHANGELOG.md')
  expect(screen.getByText('Save CHANGELOG.md before it closes?')).toBeTruthy()
  await press('Cancel')
  expect(shownText()).toBe('not saved')
  await press('Close CHANGELOG.md')
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(screen.queryByRole('tab')).toBeNull())
  expect(score.files.get('CHANGELOG.md')).toBe('not saved')
}, 30_000)

test('a file gets another name with its unsaved text; a full folder is deleted by its name', async () => {
  const { code, score } = sampleCode()
  openCode(code, `${at}?path=package.json`)
  await screen.findByLabelText('Text of package.json', {}, { timeout: 10_000 })
  typeAll('mine')
  await press('More for package.json')
  fireEvent.click(inMenu('Rename…'))
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'pack.json' } })
  await press('Rename')
  await screen.findByLabelText('Text of pack.json', {}, { timeout: 10_000 })
  expect(shownText()).toBe('mine')
  await press('Save')
  await waitFor(() => expect(score.files.get('pack.json')).toBe('mine'))
  expect(score.files.has('package.json')).toBe(false)

  await press('More for docs')
  fireEvent.click(inMenu('Delete…'))
  await press('Delete')
  const last = await button('Delete everything in it')
  expect(last.hasAttribute('disabled')).toBe(true)
  fireEvent.change(screen.getByLabelText('Name of the folder'), { target: { value: 'docs' } })
  fireEvent.click(last)
  await waitFor(() => expect(score.files.has('docs/upgrade-2.4.md')).toBe(false))

  await press('New file…')
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'notes/today.md' } })
  await press('Make it')
  await screen.findByLabelText('Text of notes/today.md', {}, { timeout: 10_000 })
}, 30_000)

test('each place says its own reason when something is off', async () => {
  const off = { state: 'off', reason: 'Docker isn’t ready on this computer.' } as const
  const closed = new TestFolder({
    ...{ ref: 'agent:builder', name: 'builder', root: null, writable: false, box: off },
    git: { state: 'refused', reason: 'That folder doesn’t exist on this machine.' },
  })
  const read = new TestFolder({ ref: 'project:score', name: 'score', writable: false, box: off })
  const code = new TestCode([closed, read])
  openCode(code, `${at}?path=package.json`)
  await screen.findByLabelText('Text of package.json', {}, { timeout: 10_000 })
  expect(screen.getByText('Score can’t write in this folder, so you can only read here.')).toBeTruthy() // prettier-ignore
  expect(editor().state.readOnly).toBe(true)
  expect(screen.queryByRole('button', { name: 'New file…' })).toBeNull()
  expect(screen.getByText(/Commands run only there, so the terminal is off/)).toBeTruthy()
  expect(screen.getByText('Docker isn’t ready on this computer.')).toBeTruthy()
  await press('Folder: score')
  fireEvent.click(screen.getByRole('option', { name: 'builder' }))
  expect((await screen.findAllByText('That folder doesn’t exist on this machine.')).length).toBe(2)
  // Neither Git nor commands are asked for where they can't work.
  expect(code.calls).toEqual([])
}, 30_000)

test('a folder that became another one keeps the unsaved texts in reach, and saves none there', async () => {
  const { code, score } = sampleCode()
  openCode(code, `${at}?path=package.json`)
  await screen.findByLabelText('Text of package.json', {}, { timeout: 10_000 })
  typeAll('mine')
  score.about.root = '/work/another'
  await press('Save')
  expect(await screen.findByText(/changed after it was shown/)).toBeTruthy()
  await screen.findByText(/from \/work\/score, which isn’t open here any more/, {}, { timeout: 10_000 }) // prettier-ignore
  await press('Show it')
  await screen.findByLabelText('Text of package.json', {}, { timeout: 10_000 })
  expect(shownText()).toBe('mine')
  expect((await button('Save')).hasAttribute('disabled')).toBe(true)
  expect(score.files.get('package.json')).toBe(FILES['package.json'])
}, 30_000)

test('a question about the file begins a message, and leaves one that was begun alone (fixed-bugs-1 #28)', async () => {
  const { code } = sampleCode()
  saveDraft('direct-builder', 'My own words')
  const { router } = openCode(code, `${at}?path=${FEED_PATH}`)
  await press('Ask builder about this file')
  // Since RT.U4-13 beside the file: the page stays, and the file goes along without words in the box.
  const box = await screen.findByRole<HTMLTextAreaElement>('combobox', { name: /^Message/ })
  await waitFor(() => expect(document.activeElement).toBe(box))
  expect(box.value).toBe('My own words')
  expect(loadDraft('direct-builder')).toBe('My own words')
  expect(router.state.location.pathname).toBe(at)
  const along = screen.getByRole('list', { name: 'Goes along with your message' })
  expect(along.textContent).toContain('feed.ts')
}, 30_000)
