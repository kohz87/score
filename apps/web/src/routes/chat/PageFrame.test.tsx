import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// What a page in a reply may do, and what ends it (decision 284). What a real browser does is in e2e/score-drawn.spec.ts.

let PageFrame: typeof import('./PageFrame.tsx').PageFrame
const isActive = vi.fn(() => true)
beforeEach(async () => {
  // Who was stopped stays so until Score is loaded again.
  vi.resetModules()
  vi.useFakeTimers()
  localStorage.clear()
  isActive.mockReturnValue(true)
  vi.stubGlobal('focus', () => {})
  Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { get isActive() { return isActive() } } }) // prettier-ignore
  ;({ PageFrame } = await import('./PageFrame.tsx'))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const show = (...names: string[]) =>
  render(
    <>
      <input aria-label="message" />
      {names.map((one) => (
        <PageFrame key={one} src={`/` + one} title={one} />
      ))}
    </>,
  )
const there = () => [...document.querySelectorAll('iframe')].map((one) => one.title)
const stopped = () => screen.queryAllByText('This page was stopped.').length
const frame = (title: string) => screen.getByTitle<HTMLIFrameElement>(title)
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
/** Plays the guard in the page: it gets its end of the channel. Messages of a channel come on real time, so this one is its own. */
async function load(title: string, answers: { now: boolean }) {
  const channel = { mine: null as unknown as { onmessage: (event: { data: unknown }) => void } }
  const inside = { postMessage: () => {} }
  vi.stubGlobal('MessageChannel', function () {
    const port1 = { onmessage: null as never, close: () => {}, postMessage: () => void (answers.now && setTimeout(() => port1.onmessage?.({ data: null } as never))) } as never as typeof channel.mine // prettier-ignore
    channel.mine = port1
    return { port1, port2: {} }
  })
  Object.defineProperty(frame(title), 'contentWindow', { configurable: true, value: { 0: inside } })
  fireEvent.load(frame(title))
  await later(1)
  return { moved: () => act(() => channel.mine.onmessage({ data: 'moved' })) }
}
/** What a browser does when a page takes the keyboard. */
const takeFocus = (title: string) => {
  act(() => frame(title).focus())
  fireEvent.blur(window)
}

test('pages start one by one, the next when the one before it answers, in closed walls and without sound', async () => {
  show('a', 'b')
  expect(there()).toEqual(['a'])
  expect(['sandbox', 'allow', 'referrerpolicy'].map((one) => frame('a').getAttribute(one))).toEqual(
    ['allow-scripts', "autoplay 'none'; focus-without-user-activation 'none'", 'no-referrer'],
  )
  expect(localStorage.getItem('score.page-starting')).toBe('/a')
  await load('a', { now: true })
  expect(there()).toEqual(['a', 'b'])
  expect(localStorage.getItem('score.page-starting')).toBe('/b')
})

test('one that never loads, or stops answering, is gone; the others come back', async () => {
  show('a', 'b', 'c')
  await load('a', { now: true })
  const answers = { now: true }
  await later(10_000)
  // `b` never came; `a` starts anew, and then `c`.
  expect([there(), stopped()]).toEqual([['a'], 1])
  await load('a', answers)
  await load('c', { now: true })
  expect(there()).toEqual(['a', 'c'])
  await later(20_000)
  expect(there()).toEqual(['a', 'c'])
  answers.now = false
  await later(15_000)
  // Nobody was starting: both go, whoever it was.
  expect([there(), stopped()]).toEqual([[], 3])
})

test('a page that takes the keyboard gives it back each time, and is stopped when it goes on', async () => {
  show('a')
  const box = screen.getByLabelText('message')
  act(() => box.focus())
  await load('a', { now: true })
  for (let time = 1; time <= 3; time++) {
    takeFocus('a')
    expect(document.activeElement).toBe(box)
  }
  expect(stopped()).toBe(0)
  takeFocus('a')
  expect([there(), stopped(), document.activeElement === box]).toEqual([[], 1, true])
})

test('the keyboard goes into a page with Tab or by a press in it, and not because the mouse rests there', async () => {
  show('a')
  const box = screen.getByLabelText('message')
  await load('a', { now: true })
  await later(2000)
  const enters = (by: 'tab' | 'press' | 'typing' | 'rest') => {
    act(() => box.focus())
    if (by === 'tab') fireEvent.keyDown(box, { key: 'Tab' })
    if (by === 'typing') fireEvent.keyDown(box, { key: 'x' })
    isActive.mockReturnValue(by !== 'rest')
    Object.assign(frame('a'), { matches: (words: string) => words === ':hover' && by !== 'tab' })
    takeFocus('a')
    return document.activeElement === frame('a')
  }
  expect(enters('press')).toBe(true)
  expect(enters('rest')).toBe(false)
  expect(enters('typing')).toBe(false)
  await later(2000)
  expect(enters('tab')).toBe(true)
})

test('a page that scrolls the chat is undone, and stopped when it goes on', async () => {
  const { container } = show('a')
  const { moved } = await load('a', { now: true })
  for (let time = 1; time <= 3; time++) {
    container.scrollTop = 300
    moved()
    expect(container.scrollTop).toBe(0)
  }
  expect(stopped()).toBe(0)
  moved()
  expect(stopped()).toBe(1)
})
