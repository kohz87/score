import type { MessagePart } from '@score/contract'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { makeMessage } from '../../bold/room/room-test-utils.tsx'
import { ComposerAttachments } from './ComposerAttachments.tsx'
import { Markdown } from './Markdown.tsx'
import { MessageItem } from './MessageItem.tsx'
import { StepPicture } from './StepPicture.tsx'

// NEW RP-7: every picture of a chat opens large, in one window, and there in its real size.

/** The picture as it is, and as large as the window lets it be. */
let [real, fit] = [
  [1440, 5000],
  [230, 800],
]
beforeEach(() => {
  ;[real, fit] = [
    [1440, 5000],
    [230, 800],
  ]
  const says = (name: string, on: object, value: () => number) =>
    vi.spyOn(on as HTMLImageElement, name as 'naturalWidth', 'get').mockImplementation(value)
  says('naturalWidth', HTMLImageElement.prototype, () => real[0]!)
  says('naturalHeight', HTMLImageElement.prototype, () => real[1]!)
  says('clientWidth', Element.prototype, () => fit[0]!)
  says('clientHeight', Element.prototype, () => fit[1]!)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const image = (mediaId: string): MessagePart => ({ kind: 'image', mediaId })
const message = (...parts: MessagePart[]) => {
  const all = makeMessage({ id: 'mine', author: { kind: 'you' }, parts })
  return <MessageItem message={all} agents={[]} />
}
const attached = (mediaId: string, name: string) =>
  ({ kind: 'upload', mediaId, name, contentType: 'image/png', size: 9 }) as const
const KINDS: [string, React.ReactNode, string, string][] = [
  ['in a message', message(image('m1')), 'Open the attached image', '/api/media/m1'],
  [
    'in the box before it is sent',
    <ComposerAttachments
      key="box"
      {...{ attachments: [attached('m1', 'page.png')], uploading: 0, sendingFiles: [], saveTo: {} }}
      {...{ setSaveTo: () => undefined, onRemove: () => undefined }}
    />,
    'Open the picture page.png',
    '/api/media/m1',
  ],
  ['in a step', <StepPicture key="step" mediaId="m1" />, 'Open the picture of the page', '/api/media/m1'], // prettier-ignore
  [
    'in a reply',
    <Markdown key="reply" text="![page](a.png)" pictures={{ agentId: 'coder' }} />,
    'Open the picture: page',
    '/api/agents/coder/workspace/picture?path=a.png',
  ],
]

test.each(KINDS)(
  'a picture %s opens large, and there in its real size and back',
  (_, node, name, src) => {
    render(<MemoryRouter>{node}</MemoryRouter>)
    const small = screen.getByRole('button', { name })
    small.focus()
    fireEvent.click(small)
    const large = within(screen.getByRole('dialog'))
    const picture = screen.getByRole('dialog').querySelector('img')!
    expect(picture.getAttribute('src')).toBe(src)
    fireEvent.load(picture)
    const isFull = () => picture.parentElement!.classList.contains('chat-large-area--full')
    expect(isFull()).toBe(false)
    fireEvent.click(large.getByRole('button', { name: 'Full size' }))
    expect(isFull()).toBe(true)
    fireEvent.click(large.getByRole('button', { name: 'Fit' }))
    expect(isFull()).toBe(false)
    for (const next of [true, false]) {
      fireEvent.click(picture)
      expect(isFull()).toBe(next)
    }
    fireEvent.click(large.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(small)
  },
)

test('a press beside it closes it, one on a picture that is whole already does nothing', () => {
  real = fit = [48, 48]
  const beneath = vi.fn()
  render(
    <MemoryRouter>
      <div onClick={beneath}>{message(image('m1'))}</div>
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Open the attached image' }))
  beneath.mockClear()
  const picture = screen.getByRole('dialog').querySelector('img')!
  fireEvent.load(picture)
  expect(screen.queryByRole('button', { name: 'Full size' })).toBeNull()
  fireEvent.click(picture)
  expect(screen.getByRole('dialog')).toBeTruthy()
  fireEvent.click(picture.parentElement!)
  expect(screen.queryByRole('dialog')).toBeNull()
  // The message it stands in hears nothing of all that.
  expect(beneath).not.toHaveBeenCalled()
})

test('its keys stay in it: Escape closes nothing of the page beneath', () => {
  const beneath = vi.fn()
  window.addEventListener('keydown', beneath)
  render(<StepPicture mediaId="m1" />)
  fireEvent.click(screen.getByRole('button'))
  fireEvent.keyDown(screen.getByRole('button', { name: 'Close' }), { key: 'Escape' })
  window.removeEventListener('keydown', beneath)
  expect(beneath).not.toHaveBeenCalled()
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('of several each opens its own, and one that is gone says so', () => {
  render(<MemoryRouter>{message(image('m1'), image('m2'), image('m3'))}</MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: 'Open the attached image 2 of 3' }))
  const large = screen.getByRole('dialog', { name: 'Attached image 2 of 3' })
  expect(large.querySelector('img')!.getAttribute('src')).toBe('/api/media/m2')
  fireEvent.click(within(large).getByRole('button', { name: 'Close' }))
  fireEvent.error(screen.getByRole('img', { name: 'Attached image 3 of 3' }))
  expect(screen.getByText('Score no longer keeps this picture.')).toBeTruthy()
  expect(screen.getAllByRole('img', { name: /^Attached image/ })).toHaveLength(2)
})
