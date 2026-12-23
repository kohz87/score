import { act, cleanup, createEvent, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ApiError } from '../../data/api.ts'
import { CLIP_TYPE } from './board-clip.ts'
import { agentOf, testCard, TestBoard, testImage } from './board-test-server.ts'
import { cardWith, openBoards } from './boards-test-helpers.tsx'
import { actsOfTab } from './use-board.ts'

// Images and the clipboard on the page of boards (RT.U2-8). The browser tests do the same with real keys, files and pictures.

const upload = vi.hoisted(() => vi.fn())
vi.mock('../../data/api.ts', async (original) => ({
  ...(await original<object>()),
  apiUpload: upload,
}))
vi.mock('./read-picture.ts', async (original) => ({
  ...(await original<object>()),
  pictureSize: (url: string) =>
    url.includes('broken') ? Promise.reject(new Error('x')) : Promise.resolve({ w: 1_600, h: 900 }),
}))

const DRAFT = testCard({ text: 'Draft notes' })
const PUSH = testCard({ x: 340, text: 'Push release' })
const PLAN = testImage({ x: 60, y: 300 })
const { mediaId } = PLAN.image!
let board: TestBoard

beforeEach(() => {
  window.sessionStorage.clear()
  actsOfTab.clear()
  upload.mockReset().mockResolvedValue({ mediaId, name: 'x', contentType: 'image/png', size: 9 })
  URL.createObjectURL = (file) => `blob:${(file as File).name}`
  URL.revokeObjectURL = () => {}
  board = new TestBoard()
  for (const item of [DRAFT, PUSH, PLAN]) board.act({ type: 'add', item })
  board.act({ type: 'connect', id: testCard().id, from: DRAFT.id, to: PUSH.id })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const canvas = () => screen.getByRole('application', { name: 'Board' })
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const key = (name: string, more: object = {}) =>
  !fireEvent.keyDown(document.activeElement!, { key: name, ...more })
const said = () => document.querySelector('.board-page .bold-sr-only')!.textContent
const chosen = () => document.querySelectorAll('.board-item[data-selected]').length
const status = () => document.querySelector('.board-status')!.textContent
const png = (name = 'floor plan.png') => new File(['x'], name, { type: 'image/png' })

/** What a clipboard event carries. */
function clip(held: Record<string, string> = {}, files: File[] = []) {
  const data = new Map(Object.entries(held))
  return {
    ...{ files, data, setData: (type: string, text: string) => void data.set(type, text) },
    getData: (type: string) => data.get(type) ?? '',
  }
}
/** True when Score took it. */
function send(
  type: 'copy' | 'cut' | 'paste',
  clipboardData: object,
  on: Element = document.activeElement!,
) {
  const event = createEvent[type](on, { clipboardData })
  fireEvent(on, event)
  return event.defaultPrevented
}
const items = () => [...board.copy.items.values()]

test('an image shows its picture from Score, its name and who added it, and can be renamed', async () => {
  await openBoards([board])
  const card = cardWith('Floor plan')
  expect(card.getAttribute('aria-label')).toBe('Image, Floor plan, by builder')
  const picture = card.querySelector('img')!
  expect(picture.getAttribute('src')).toBe(`/api/media/${mediaId}`)
  expect(picture.getAttribute('loading')).toBe('lazy')
  fireEvent.doubleClick(card)
  const field = screen.getByRole('textbox', { name: 'Name of the image' })
  fireEvent.change(field, { target: { value: 'Ground floor' } })
  fireEvent.blur(field)
  await waitFor(() => expect(board.copy.items.get(PLAN.id)!.text).toBe('Ground floor'))
  fireEvent.error(picture)
  expect(screen.getByText('The picture can’t be loaded.')).toBeDefined()
  fireEvent.click(button('Try again'))
  expect(cardWith('Ground floor').querySelector('img')).not.toBeNull()
})

test('its corner makes it larger in proportion, and so do the keys', async () => {
  await openBoards([board])
  const at = (x: number, y: number) => ({
    button: 0,
    isPrimary: true,
    pointerId: 1,
    clientX: x,
    clientY: y,
  })
  expect(document.querySelector('[data-board-grip]')).toBeNull()
  fireEvent.pointerDown(cardWith('Floor plan'), at(0, 0))
  fireEvent.pointerUp(window, at(0, 0))
  const grip = document.querySelector('[data-board-grip]')!
  fireEvent.pointerDown(grip, at(0, 0))
  fireEvent.pointerMove(window, at(160, 90))
  expect(cardWith('Floor plan').style).toMatchObject({ width: '640px', height: '360px' })
  fireEvent.pointerUp(window, at(160, 90))
  await waitFor(() =>
    expect(board.copy.items.get(PLAN.id)).toMatchObject({ x: 60, y: 300, w: 640, h: 360 }),
  )
  act(() => canvas().focus())
  key(',')
  await waitFor(() => expect(said()).toBe('Now 620 wide and 349 high.'))
  await waitFor(() => expect(board.copy.items.get(PLAN.id)).toMatchObject({ w: 620, h: 349 }))
  fireEvent.click(button('Undo'))
  await waitFor(() => expect(board.copy.items.get(PLAN.id)).toMatchObject({ w: 640, h: 360 }))
})

test('pasted images show a place with progress, lie side by side, and are cards once they are stored', async () => {
  let part: (progress: object) => void = () => {}
  let end: () => void = () => {}
  upload.mockImplementationOnce((_path, _form, track) => {
    part = track as typeof part
    return new Promise((resolve) => (end = () => resolve({ mediaId })))
  })
  await openBoards([board])
  act(() => canvas().focus())
  expect(send('paste', clip({}, [png(), png('image.png')]))).toBe(true)
  const bar = await screen.findByRole('progressbar', { name: 'Uploading floor plan' })
  act(() => part({ loaded: 1, total: 4 }))
  expect(bar.getAttribute('aria-valuenow')).toBe('25')
  await waitFor(() => expect(board.copy.items.size).toBe(4))
  act(() => end())
  await waitFor(() => expect(board.copy.items.size).toBe(5))
  const [image, first] = items().slice(3)
  expect([first!.text, image!.text]).toEqual(['floor plan', 'Image'])
  expect(image).toMatchObject({ x: first!.x + 500, y: first!.y, w: 480, h: 270, kind: 'image' })
  expect(screen.queryByRole('progressbar')).toBeNull()
  await waitFor(() => expect(chosen()).toBe(2))
  const form = upload.mock.calls[0]![1] as FormData
  expect([upload.mock.calls[0]![0], (form.get('file') as File).name]).toEqual([
    'media',
    'floor plan.png',
  ])
})

test('one that fails says why where it would lie, and leaves nothing behind', async () => {
  upload.mockRejectedValueOnce(new ApiError(507, 'media_quota_exceeded', 'Full.'))
  await openBoards([board])
  const chooser = document.querySelector<HTMLInputElement>('input[type="file"]')!
  const click = vi.spyOn(chooser, 'click')
  fireEvent.click(button('+ Image'))
  act(() => canvas().focus())
  key('i')
  expect(click).toHaveBeenCalledTimes(2)
  expect(chooser.accept).toBe('image/png,image/jpeg,image/gif,image/webp')
  fireEvent.change(chooser, { target: { files: [png()] } })
  const problem = 'Score’s attachment storage is full, so the picture wasn’t saved.'
  await screen.findByText(problem, { selector: '.board-upload p' })
  expect(said()).toBe(problem)
  expect(board.copy.items.size).toBe(3)
  fireEvent.click(button('Try again'))
  await waitFor(() => expect(board.copy.items.size).toBe(4))
  expect(document.querySelector('.board-upload')).toBeNull()

  const wrong = [new File(['x'], 'logo.svg', { type: 'image/svg+xml' }), png('broken.png')]
  fireEvent.change(chooser, { target: { files: wrong } })
  await waitFor(() =>
    expect(status()).toContain(
      'logo.svg isn’t a picture for a board. A board takes PNG, JPEG, GIF and WebP. 1 more file wasn’t added either.',
    ),
  )
  expect(document.querySelector('.board-upload')).toBeNull()
  expect(upload).toHaveBeenCalledTimes(2)
})

test('files dropped on the canvas are added there, and beside it the browser opens none', async () => {
  await openBoards([board])
  const drag = (type: 'dragOver' | 'drop', on: Element, files: File[]) => {
    const dataTransfer = { types: ['Files'], files, dropEffect: '' }
    const event = createEvent[type](on, { dataTransfer })
    fireEvent(on, event)
    return [event.defaultPrevented, (event as DragEvent).dataTransfer!.dropEffect]
  }
  expect(drag('dragOver', canvas(), [])).toEqual([true, 'copy'])
  expect(canvas().hasAttribute('data-over')).toBe(true)
  expect(drag('dragOver', button('Undo'), [])).toEqual([true, 'none'])
  expect(canvas().hasAttribute('data-over')).toBe(false)
  drag('drop', button('Undo'), [png()])
  drag('drop', canvas(), [png()])
  await waitFor(() => expect(board.copy.items.size).toBe(4))
  expect(upload).toHaveBeenCalledTimes(1)
})

test('pasted text is a sticky, also of rich text, and a long one is cut with a notice', async () => {
  await openBoards([board])
  act(() => canvas().focus())
  send('paste', clip({ 'text/plain': 'Call the printer', 'text/html': '<b>Call</b>' }))
  await waitFor(() =>
    expect(items().at(-1)).toMatchObject({ kind: 'sticky', text: 'Call the printer' }),
  )
  send('paste', clip({ 'text/plain': 'x'.repeat(3_000) }))
  await waitFor(() => expect(items().at(-1)!.text).toHaveLength(2_000))
  expect(status()).toContain('The text was longer than 2,000 characters. The rest was left out.')
  // Cards from elsewhere that aren't right are the text beside them.
  const forged = JSON.stringify({
    score: 'board',
    cards: [{ ...DRAFT, by: agentOf('builder') }],
    links: [],
  })
  send('paste', clip({ [CLIP_TYPE]: forged, 'text/plain': 'forged' }))
  await waitFor(() =>
    expect(items().at(-1)).toMatchObject({ text: 'forged', by: { kind: 'person' } }),
  )
})

test('a paste, copy or cut that is meant for a field, a dialog or selected text stays the browser’s', async () => {
  await openBoards([board])
  fireEvent.pointerDown(cardWith('Draft notes'), { button: 0, isPrimary: true, pointerId: 1 })
  const all = (on?: Element) =>
    (['copy', 'cut', 'paste'] as const).map((type) => send(type, clip({ 'text/plain': 'x' }), on))
  const none = [false, false, false]
  const select = screen.getByRole('combobox')
  act(() => select.focus())
  expect(all()).toEqual(none)
  fireEvent.doubleClick(cardWith('Draft notes'))
  expect(all(screen.getByRole('textbox', { name: 'Text of the card' }))).toEqual(none)
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  act(() => canvas().focus())
  key('?')
  expect(all()).toEqual(none)
  fireEvent(document.querySelector('dialog')!, new Event('cancel', { cancelable: true }))
  key('c')
  expect(all()).toEqual(none)
  key('Escape')
  window.getSelection()!.selectAllChildren(document.querySelector('h1')!)
  expect(all().slice(0, 2)).toEqual([false, false])
  expect(board.copy.items.size).toBe(3 + 1)
})

test('cards are copied with their connections to another board, and one Undo takes them back', async () => {
  const other = new TestBoard('board-2', 'Retro')
  const first = await openBoards([board, other])
  act(() => canvas().focus())
  key('a', { ctrlKey: true })
  expect(said()).toBe('3 cards chosen.')
  const held = clip()
  // The key itself is left to the browser, whose copy follows.
  expect(key('c', { ctrlKey: true })).toBe(false)
  expect(send('copy', held)).toBe(true)
  expect(said()).toBe('3 cards copied.')
  expect(held.data.get('text/plain')).toBe('Draft notes\n\nPush release\n\nFloor plan')
  first.unmount()

  await openBoards([board, other], { path: '/b/boards/board-2' })
  act(() => canvas().focus())
  send('paste', held)
  await waitFor(() => expect(other.copy.items.size).toBe(3))
  await waitFor(() => expect(other.copy.links.size).toBe(1))
  expect(chosen()).toBe(3)
  key('z', { ctrlKey: true })
  await waitFor(() => expect(said()).toBe('Undone.'))
  await waitFor(() => expect([other.copy.items.size, other.copy.links.size]).toEqual([0, 0]))
  expect(board.copy.items.size).toBe(3)
})

test('cut, duplicate and delete are for all chosen cards, each one step', async () => {
  await openBoards([board])
  act(() => canvas().focus())
  key('Tab')
  key(' ')
  expect(said()).toBe('Kept. 1 card chosen.')
  key('Tab')
  expect(chosen()).toBe(2)
  key('d', { ctrlKey: true })
  await waitFor(() => expect(board.copy.items.size).toBe(5))
  await waitFor(() => expect(board.copy.links.size).toBe(2))
  expect(
    items()
      .slice(3)
      .map(({ x, y, text }) => [x, y, text]),
  ).toEqual([
    [80, 110, 'Draft notes'],
    [360, 110, 'Push release'],
  ])
  expect(send('cut', clip())).toBe(true)
  expect(said()).toBe('2 cards deleted. Undo with Control Z.')
  await waitFor(() => expect(board.copy.items.size).toBe(3))
  key('z', { ctrlKey: true })
  await waitFor(() => expect([board.copy.items.size, board.copy.links.size]).toEqual([5, 2]))
  key('z', { ctrlKey: true })
  await waitFor(() => expect([board.copy.items.size, board.copy.links.size]).toEqual([3, 1]))
})

test('the menu copies, pastes and duplicates what Shift and a click have chosen', async () => {
  await openBoards([board])
  const down = (text: string, shiftKey = false) =>
    fireEvent.pointerDown(cardWith(text), { button: 0, isPrimary: true, pointerId: 1, shiftKey })
  down('Draft notes')
  down('Push release', true)
  expect(said()).toBe('2 cards chosen.')
  // Nothing can be pulled or edited while there are several.
  expect(document.querySelector('[data-board-grip]')).toBeNull()
  fireEvent.contextMenu(cardWith('Draft notes'), { button: 2 })
  const rows = [...document.querySelectorAll('.board-menu [role="menuitem"]')].map(
    (row) => row.textContent,
  )
  expect(rows).toEqual([
    ...['Choose more', 'Copy 2 cards', 'Paste', 'Duplicate 2 cards', 'Delete 2 cards'],
  ])
  fireEvent.click(screen.getByText('Copy 2 cards'))
  expect(said()).toBe('Copied on this page.')
  // This browser hands over no clipboard, but what was copied here is still known.
  fireEvent.contextMenu(cardWith('Floor plan'), { button: 2 })
  expect(screen.getByText('Edit name')).toBeDefined()
  fireEvent.click(screen.getByText('Paste'))
  await waitFor(() => expect([board.copy.items.size, board.copy.links.size]).toEqual([5, 2]))
})

test('why a file wasn’t taken stays to be read when the others arrive (U2-9f)', async () => {
  await openBoards([board])
  const chooser = document.querySelector<HTMLInputElement>('input[type="file"]')!
  const files = [png(), new File(['x'], 'logo.svg', { type: 'image/svg+xml' })]
  fireEvent.change(chooser, { target: { files } })
  await waitFor(() => expect(board.copy.items.size).toBe(4))
  expect(status()).toContain('logo.svg isn’t a picture for a board.')
})

test('images whose page is left before they are read lie where the person was (U2-9g)', async () => {
  const stage = await openBoards([board])
  const area = canvas()
  Object.defineProperties(area, {
    clientWidth: { value: 800 },
    clientHeight: { value: 600 },
  })
  area.scrollLeft = 4_000
  area.scrollTop = 3_000
  act(() => area.focus())
  send('paste', clip({}, [png()]))
  stage.unmount()
  await waitFor(() => expect(board.copy.items.size).toBe(4))
  expect(items().at(-1)).toMatchObject({ x: 4_160, y: 3_165, w: 480, h: 270 })
})

test('a picture with the wrong ending is sent without a type, so that the server looks itself (U2-9h)', async () => {
  await openBoards([board])
  act(() => canvas().focus())
  send('paste', clip({}, [new File(['x'], 'photo.jpg', { type: 'image/jpeg' })]))
  await waitFor(() => expect(board.copy.items.size).toBe(4))
  const file = (upload.mock.calls[0]![1] as FormData).get('file') as File
  expect([file.name, file.type]).toEqual(['photo.jpg', ''])
})

test('a running upload is cancelled: the request ends, its place goes, and no card comes (U2-9k)', async () => {
  let signal: AbortSignal | undefined
  upload.mockImplementationOnce((...given: unknown[]) => {
    signal = given[5] as AbortSignal
    return new Promise((_, reject) =>
      signal!.addEventListener('abort', () => reject(signal!.reason as Error)),
    )
  })
  await openBoards([board])
  act(() => canvas().focus())
  send('paste', clip({}, [png()]))
  const cancel = await screen.findByRole('button', { name: 'Cancel the upload of floor plan' })
  act(() => cancel.focus())
  fireEvent.click(cancel)
  expect(signal!.aborted).toBe(true)
  expect(document.querySelector('.board-upload')).toBeNull()
  expect(document.activeElement).toBe(canvas())
  await waitFor(() => expect(said()).toBe('Upload cancelled.'))
  expect(board.copy.items.size).toBe(3)
  expect(status()).toBe('')
})
