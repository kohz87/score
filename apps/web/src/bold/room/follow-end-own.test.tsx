import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { showOwn } from './follow-end.ts'
import { geometry, Stream, tick } from './follow-end-helpers.tsx'

// Who moves the reader: they themselves and what they send, never the browser nor what others write (BUG GT-7, GT-8).

afterEach(cleanup)

test('whoever writes further up is taken to their message, also when it is drawn later or grows; what others write moves nobody', async () => {
  const view = render(<Stream />)
  const el = view.getByTestId('stream')
  el.id = 'bold-room-stream'
  let height = 1000
  geometry(el, () => height)
  await act(tick)
  el.scrollTop = 300
  el.dispatchEvent(new Event('scroll'))
  height = 1100
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(300)
  showOwn(el)
  expect(el.scrollTop).toBe(1100)
  // It is drawn, and a goal’s “Opening the goal…” becomes the card.
  height = 1900
  el.append(document.createElement('section'))
  await act(tick)
  expect(el.scrollTop).toBe(1900)
  // Up again: the answer to it pulls nobody.
  el.scrollTop = 300
  el.dispatchEvent(new Event('scroll'))
  height = 2400
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(300)
})

test('one’s own message is shown although a link was seeking, or another message is still being edited', async () => {
  const view = render(<Stream />)
  const el = view.getByTestId('stream')
  let height = 1000
  geometry(el, () => height)
  await act(tick)
  view.rerender(<Stream seeking />)
  el.scrollTop = 200
  showOwn(el, () => view.rerender(<Stream />))
  // Drawn before the stream hears that the link let go.
  height = 1300
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1300)

  const box = document.createElement('div')
  box.className = 'bold-edit'
  const text = document.createElement('textarea')
  box.append(text)
  el.append(box)
  text.focus()
  await act(tick)
  el.scrollTop = 200
  el.dispatchEvent(new Event('scroll'))
  text.blur()
  showOwn(el)
  height = 1600
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(1600)
})

test.each([
  ['the browser holds what they see when something above folds: they stay at the end', 400, 1500],
  ['the reader goes up in the step in which more comes: they are left there', 0, 589],
])('%s (BUG GT-7)', async (_, folds, stands) => {
  const view = render(<Stream />)
  const el = view.getByTestId('stream')
  let height = 1000
  geometry(el, () => height)
  // A line that begins 950 px down, as a browser would tell of it.
  let from = 950
  const line = el.querySelector('p')!
  line.getBoundingClientRect = () => new DOMRect(0, from - el.scrollTop, 100, 20)
  el.scrollTop = 900
  el.dispatchEvent(new Event('scroll'))
  await act(tick)
  height = 1500
  // It gets a little smaller itself.
  from -= folds + (folds && 8)
  el.scrollTop = folds ? 900 - folds : 589
  el.append(document.createElement('p'))
  await act(tick)
  expect(el.scrollTop).toBe(stands)
})
