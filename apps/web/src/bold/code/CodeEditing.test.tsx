import { undo } from '@codemirror/commands'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { FEED_PATH, FILES, sampleCode } from './code-test-server.ts'
import { editor, openCode, openFile, shownText, typeAll } from './code-test-helpers.tsx'

// RT.U4-13: Code as an editor, on the scripted server.

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})
afterEach(() => {
  cleanup()
  // The page ends: what it was to write a moment later, it writes now.
  window.dispatchEvent(new Event('pagehide'))
  vi.unstubAllGlobals()
})
const at = `/b/code/${encodeURIComponent('project:score')}`
const loaded = (path: string) => screen.findByLabelText(`Text of ${path}`, {}, { timeout: 10_000 })
const ctrl = (key: string, more = {}) =>
  fireEvent.keyDown(document.body, { key, ctrlKey: true, ...more })
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(`^${name}`) })
const head = () => editor().state.selection.main.head

test('a jump to a line is not done again in another tab, and each tab keeps its place and undo (NEW U4-13a, NEW U4-13c)', async () => {
  const { code } = sampleCode()
  openCode(code, `${at}?path=${FEED_PATH}&line=6`)
  await loaded(FEED_PATH)
  await waitFor(() => expect(button('Line 6, column 1')).toBeTruthy())
  act(() => editor().dispatch({ selection: { anchor: 3 } }))
  await openFile('package.json')
  expect(head()).toBe(0)
  act(() => editor().dispatch({ changes: { from: 0, insert: 'mine' }, selection: { anchor: 4 } }))
  fireEvent.click(tab('feed.ts'))
  await loaded(FEED_PATH)
  expect(head()).toBe(3)
  fireEvent.click(tab('package.json'))
  await loaded('package.json')
  expect(head()).toBe(4)
  expect(shownText()).toBe(`mine${FILES['package.json']}`)
  act(() => void undo(editor()))
  expect(shownText()).toBe(FILES['package.json'])
  // Led to a line of one file while the other is open: its tab doesn't lead there too.
  act(() => editor().dispatch({ selection: { anchor: 0 } }))
  ctrl('p')
  const field = await screen.findByRole('combobox', { name: 'Name of a file' })
  fireEvent.change(field, { target: { value: 'feed.ts:4' } })
  await waitFor(() => expect(screen.getAllByRole('option', { name: /feed.ts/ }).length).toBeGreaterThan(0)) // prettier-ignore
  fireEvent.keyDown(field, { key: 'Enter' })
  await loaded(FEED_PATH)
  await waitFor(() => expect(button('Line 4, column 1')).toBeTruthy())
  fireEvent.click(tab('package.json'))
  await loaded('package.json')
  expect(head()).toBe(0)
}, 30_000)

test('a file that can’t be written says why, at once and not at the save (NEW U4-13d)', async () => {
  const { code, score } = sampleCode()
  score.fixed.set('package.json', 'link')
  openCode(code, `${at}?path=package.json`)
  await loaded('package.json')
  expect(screen.getByText(/This file is behind a link/)).toBeTruthy()
  expect(editor().state.readOnly).toBe(true)
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  await openFile(FEED_PATH)
  expect(editor().state.readOnly).toBe(false)
  expect(button('Save').hasAttribute('disabled')).toBe(true)
}, 30_000)

test('Ctrl+P: a name is typed, Enter opens the nearest, at the line when there is one', async () => {
  const { code } = sampleCode()
  openCode(code, `${at}?path=package.json`)
  await loaded('package.json')
  expect(ctrl('p')).toBe(false)
  const box = await screen.findByRole('dialog', { name: 'Go to a file' })
  const field = within(box).getByRole('combobox')
  fireEvent.change(field, { target: { value: 'feed.ts:4' } })
  await waitFor(() => expect(within(box).getAllByRole('option')[0]!.title).toBe(FEED_PATH))
  fireEvent.keyDown(field, { key: 'Enter' })
  await loaded(FEED_PATH)
  await waitFor(() => expect(button('Line 4, column 1')).toBeTruthy())
  expect(screen.queryByRole('dialog', { name: 'Go to a file' })).toBeNull()
}, 30_000)

test('Ctrl+P stays the browser’s on another page', async () => {
  const { router } = openCode(sampleCode().code, at)
  await screen.findByText('Choose a file to read or change it.')
  await act(() => router.navigate('/b/today'))
  expect(ctrl('p')).toBe(true)
}, 30_000)

test('Ctrl+G and the place in the bar go to a line', async () => {
  openCode(sampleCode().code, `${at}?path=${FEED_PATH}`)
  await loaded(FEED_PATH)
  fireEvent.click(button('Line 1, column 1'))
  const field = await screen.findByRole('textbox', { name: 'Line' })
  fireEvent.change(field, { target: { value: '5:3' } })
  fireEvent.submit(field.closest('form')!)
  await waitFor(() => expect(button('Line 5, column 3')).toBeTruthy())
  ctrl('g')
  expect(await screen.findByRole('dialog', { name: 'Go to a line' })).toBeTruthy()
}, 30_000)

test('the search in all files asks once one stops typing, and a press opens the place', async () => {
  const { code, score } = sampleCode()
  score.cut = 'Only a part was searched.'
  openCode(code, `${at}?path=package.json`)
  await loaded('package.json')
  const asked: string[] = []
  const real = window.fetch
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
    if (input.includes('/search?')) asked.push(new URL(input, 'http://x').searchParams.get('text')!)
    return real(input, init)
  })
  ctrl('F', { shiftKey: true })
  const field = await screen.findByRole('textbox', { name: 'Search in all files' })
  for (const value of ['l', 'loa', 'loadFeed(roomId'])
    fireEvent.change(field, { target: { value } })
  const hit = await screen.findByRole('button', { name: /^Line\s*4/ }, { timeout: 5_000 })
  expect(asked).toEqual(['loadFeed(roomId'])
  expect(screen.getByText('1 hit in 1 file')).toBeTruthy()
  expect(screen.getByText('Only a part was searched.')).toBeTruthy()
  fireEvent.click(hit)
  await loaded(FEED_PATH)
  await waitFor(() => {
    const { from, to } = editor().state.selection.main
    expect(editor().state.sliceDoc(from, to)).toBe('loadFeed(roomId')
  })
}, 30_000)

test('what was given up when a tab closed doesn’t come back with an undo', async () => {
  openCode(sampleCode().code, `${at}?path=package.json`)
  await loaded('package.json')
  typeAll('mine')
  fireEvent.click(await screen.findByRole('button', { name: 'Close package.json' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }))
  await openFile('package.json')
  act(() => void undo(editor()))
  expect(shownText()).toBe(FILES['package.json'])
}, 30_000)
