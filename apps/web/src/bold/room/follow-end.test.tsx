import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { askPlace } from '../../routes/chat/hold-place.ts'
import { showOwnGoal, useFollowEnd } from './follow-end.ts'
import { ScrollHold } from './ScrollHold.tsx'

afterEach(cleanup)

function Stream({ seeking = false }: { seeking?: boolean }) {
  const ref = useFollowEnd('room', seeking)
  return (
    <div ref={ref} data-testid="stream">
      <p>one</p>
    </div>
  )
}

function geometry(el: HTMLElement, height: () => number) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: height })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: 100 })
}

const tick = () => new Promise((done) => setTimeout(done, 0))

test('a reader who scrolls up is not snapped back by the next mutation, even before the scroll event', async () => {
  const view = render(<Stream />)
  const el = view.getByTestId('stream')
  let height = 1000
  geometry(el, () => height)
  await act(tick)
  // Follows while at the end.
  height = 1200
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1200)
  // Scroll up and let a mutation land in the same task: no scroll event has been dispatched yet.
  el.scrollTop = 300
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(300)
  // Still put when more arrives after the scroll event.
  el.dispatchEvent(new Event('scroll'))
  height = 1400
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(300)
})

test('a wheel gesture upward leaves the end at once', async () => {
  const view = render(<Stream />)
  const el = view.getByTestId('stream')
  let height = 1000
  geometry(el, () => height)
  await act(tick)
  el.dispatchEvent(new WheelEvent('wheel', { deltaY: -40 }))
  el.scrollTop = 0
  height = 1200
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(0)
})

test('a stream that gets shorter while the reader is at the end keeps following', async () => {
  const view = render(<Stream />)
  const el = view.getByTestId('stream')
  let height = 1200
  geometry(el, () => height)
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1200)
  // A card collapses: the browser clamps scrollTop down with the height; the reader did not move.
  height = 900
  el.scrollTop = 800
  el.dispatchEvent(new Event('scroll'))
  height = 1100
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1100)
})

test('a view that gets taller while the reader is at the end keeps following', async () => {
  const view = render(<Stream />)
  const el = view.getByTestId('stream')
  let height = 1200
  let visible = 100
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => height })
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => visible })
  await act(tick)
  el.scrollTop = 1100
  el.dispatchEvent(new Event('scroll'))
  // The needs-you chip's row goes: the browser clamps scrollTop with nothing inside the stream changing.
  visible = 144
  el.scrollTop = 1056
  el.dispatchEvent(new Event('scroll'))
  height = 1400
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1400)
})

test('interaction UI (the hover action row) never moves a reader near the end; content that grows the stream does', async () => {
  const view = render(<Stream />)
  const el = view.getByTestId('stream')
  let height = 1000
  geometry(el, () => height)
  await act(tick)
  el.scrollTop = 850
  el.dispatchEvent(new Event('scroll'))
  const row = document.createElement('div')
  row.className = 'bold-acts'
  el.append(row)
  await act(tick)
  expect(el.scrollTop).toBe(850)
  // Even a growing act row is not content.
  height = 1040
  const button = document.createElement('button')
  row.append(button)
  await act(tick)
  expect(el.scrollTop).toBe(850)
  // A new message is.
  height = 1200
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1200)
})

test('the stream box getting shorter keeps the end while following, and leaves a reader who scrolled up alone', async () => {
  // jsdom has no ResizeObserver: a stand-in that the test fires by hand.
  const observers: (() => void)[] = []
  const previous = globalThis.ResizeObserver
  globalThis.ResizeObserver = class {
    constructor(private readonly callback: () => void) {
      observers.push(() => this.callback())
    }
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  try {
    const view = render(<Stream />)
    const el = view.getByTestId('stream')
    geometry(el, () => 1000)
    await act(tick)
    el.scrollTop = 900
    // The composer grew: the box is 17px shorter, nothing inside changed.
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 83 })
    el.scrollTop = 900
    observers.forEach((fire) => fire())
    expect(el.scrollTop).toBe(1000)
    // A reader who scrolled up is not moved by a resize.
    el.scrollTop = 200
    el.dispatchEvent(new Event('scroll'))
    observers.forEach((fire) => fire())
    expect(el.scrollTop).toBe(200)
  } finally {
    globalThis.ResizeObserver = previous
  }
})

test('while the person is in the edit box nothing follows, closing it moves nothing, and then it follows again', async () => {
  const view = render(<Stream />)
  const el = view.getByTestId('stream')
  let height = 1000
  geometry(el, () => height)
  await act(tick)
  // A box kept from an earlier visit, with the person elsewhere, holds nothing: the chat still opens at its end.
  const box = document.createElement('div')
  box.className = 'bold-edit'
  const text = document.createElement('textarea')
  box.append(text)
  height = 1200
  el.append(box)
  await act(tick)
  expect(el.scrollTop).toBe(1200)
  el.scrollTop = 1100
  el.dispatchEvent(new Event('scroll'))
  // In the box: an answer that streams in below leaves the text where it is, also once the focus is on a button.
  text.focus()
  height = 1500
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1100)
  text.blur()
  height = 1700
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1100)
  // Closing swaps the box for the message, a little taller here.
  height = 1720
  box.remove()
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1100)
  // Back at the end, new messages are followed as ever.
  el.scrollTop = 1620
  el.dispatchEvent(new Event('scroll'))
  height = 1800
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1800)
})

test('what a person opens in a code block doesn’t scroll the chat, and new messages do again from the end (RT.U1-21c)', async () => {
  const view = render(<Stream />)
  const el = view.getByTestId('stream')
  let height = 1000
  geometry(el, () => height)
  const block = document.createElement('figure')
  el.append(block)
  await act(tick)
  expect(el.scrollTop).toBe(1000)
  el.scrollTop = 900
  el.dispatchEvent(new Event('scroll'))
  // Preview: a taller frame in the place of the code, whose page loads a moment later.
  block.dataset.held = 'true'
  const frame = document.createElement('iframe')
  height = 1400
  block.append(frame)
  await act(tick)
  frame.dispatchEvent(new Event('load'))
  await act(tick)
  expect(el.scrollTop).toBe(900)
  // The end is below the page now: what arrives there doesn't pull the person away from it.
  height = 1500
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(900)
  // Back at the end, new messages are followed.
  el.scrollTop = 1400
  el.dispatchEvent(new Event('scroll'))
  height = 1600
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1600)
})

test('a message that a search went to stays in view when the search lets go before the scroll event (RT.U3-16)', async () => {
  const view = render(<Stream />)
  const el = view.getByTestId('stream')
  let height = 1000
  geometry(el, () => height)
  el.append(document.createElement('p'))
  height = 1200
  await act(tick)
  expect(el.scrollTop).toBe(1200)
  view.rerender(<Stream seeking />)
  // Scrolled to the message, and let go in the same frame.
  el.scrollTop = 400
  view.rerender(<Stream />)
  expect(el.scrollTop).toBe(400)
  el.dispatchEvent(new Event('scroll'))
  height = 1500
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(400)
  // One that found nothing to go to leaves the chat at its end.
  el.scrollTop = 1400
  el.dispatchEvent(new Event('scroll'))
  view.rerender(<Stream seeking />)
  view.rerender(<Stream />)
  height = 1700
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1700)
})

test.each(['code', 'steps'])(
  'folding %s from further up leaves the reader where the fold left them, though the end is near then',
  async (what) => {
    const view = render(<Stream />)
    const el = view.getByTestId('stream')
    let height = 1000
    geometry(el, () => height)
    const block = document.createElement('figure')
    el.append(block)
    await act(tick)
    // Open, and the reader is in the middle of it.
    if (what === 'code') block.dataset.held = 'true'
    height = 1400
    el.scrollTop = 700
    el.dispatchEvent(new Event('scroll'))
    // Folded: the head comes back into view, 47 px before the end. The browser tells of its scroll afterwards.
    height = 1000
    el.scrollTop = 853
    if (what === 'code') block.append('Show all')
    else askPlace(el, el)
    await act(tick)
    el.dispatchEvent(new Event('scroll'))
    height = 1010
    el.append(document.createElement('p'))
    await act(tick)
    expect(el.scrollTop).toBe(853)
    // Going on towards the end themselves they are followed again.
    el.scrollTop = 880
    el.dispatchEvent(new Event('scroll'))
    height = 1100
    el.append(document.createElement('p'))
    await act(tick)
    expect(el.scrollTop).toBe(1100)
  },
)

test('folding what was opened at the end brings the reader back to the end, and new messages are followed', async () => {
  const view = render(<Stream />)
  const el = view.getByTestId('stream')
  let height = 1000
  geometry(el, () => height)
  el.append(document.createElement('p'))
  await act(tick)
  el.scrollTop = 900
  el.dispatchEvent(new Event('scroll'))
  height = 1400
  askPlace(el, el)
  height = 1000
  askPlace(el, el)
  height = 1100
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1100)
})

test('whoever writes a goal further up is taken to its card, also while that is still growing; no other message does it', async () => {
  const view = render(<Stream />)
  const el = view.getByTestId('stream')
  el.id = 'bold-room-stream'
  let height = 1000
  geometry(el, () => height)
  await act(tick)
  el.scrollTop = 300
  el.dispatchEvent(new Event('scroll'))
  const message = { parts: [{ kind: 'text' as const, text: 'Hello' }] }
  showOwnGoal(message)
  expect(el.scrollTop).toBe(300)
  height = 1200
  showOwnGoal({ parts: [{ kind: 'goal', goalId: 'goal-1' }] })
  expect(el.scrollTop).toBe(1200)
  // “Opening the goal…” becomes the card.
  height = 1900
  el.append(document.createElement('section'))
  await act(tick)
  expect(el.scrollTop).toBe(1900)
})

/** A fold from further up: 47 px before the end, and no longer followed. */
async function folded(el: HTMLElement, set: (height: number) => void) {
  await act(tick)
  set(1400)
  el.scrollTop = 700
  el.dispatchEvent(new Event('scroll'))
  set(1000)
  el.scrollTop = 853
  askPlace(el, el)
}

test('a request that comes or goes leaves the reader where a fold left them, and keeps who is at the end there', async () => {
  function Chat({ requests }: { requests: string }) {
    const ref = useFollowEnd('room', false)
    return (
      <>
        <div ref={ref} id="bold-room-stream" data-testid="stream" />
        <ScrollHold of={requests} />
      </>
    )
  }
  const view = render(<Chat requests="" />)
  const el = view.getByTestId('stream')
  let height = 1000
  geometry(el, () => height)
  await folded(el, (to) => (height = to))
  view.rerender(<Chat requests="pending" />)
  expect(el.scrollTop).toBe(853)
  // Near the end by their own scrolling they are followed, here too.
  el.scrollTop = 870
  el.dispatchEvent(new Event('scroll'))
  view.rerender(<Chat requests="denied" />)
  expect(el.scrollTop).toBe(1000)
})

test('after a fold, a change of size and then a scroll of the browser’s own don’t start following again', async () => {
  const view = render(<Stream />)
  const el = view.getByTestId('stream')
  let height = 1000
  geometry(el, () => height)
  await folded(el, (to) => (height = to))
  // A line comes below.
  height = 1010
  el.append(document.createElement('p'))
  await act(tick)
  // One comes above: the browser holds the text in its place and tells of a scroll.
  height = 1030
  el.scrollTop = 873
  el.prepend(document.createElement('p'))
  await act(tick)
  el.dispatchEvent(new Event('scroll'))
  height = 1050
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(873)
  // Going to the very end is always the reader's own.
  el.scrollTop = 950
  el.dispatchEvent(new Event('scroll'))
  height = 1100
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1100)
})
