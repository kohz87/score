import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { playFrame } from './played-frame.ts'

// What a page in a reply may do, and what ends it (decision 284). What a real browser does is in e2e/score-drawn.spec.ts.

let PageFrame: typeof import('./PageFrame.tsx').PageFrame
let DrawingFrame: typeof import('./DrawingFrame.tsx').DrawingFrame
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
  ;({ DrawingFrame } = await import('./DrawingFrame.tsx'))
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
const load = (title: string, answers: { now: boolean }) => playFrame(frame(title), answers)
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

test('a page that takes the keyboard gives it back, and is stopped the first time', async () => {
  show('a')
  const box = screen.getByLabelText('message')
  act(() => box.focus())
  await load('a', { now: true })
  takeFocus('a')
  expect([there(), stopped(), document.activeElement === box]).toEqual([[], 1, true])
})

test.each(['taken', 'moved'])(
  'a page that says it has %s the keyboard gives it back, also when Score’s own field seems to have it',
  async (word) => {
    show('a')
    const box = screen.getByLabelText('message')
    act(() => box.focus())
    const { says } = await load('a', { now: true })
    const heard: string[] = []
    for (const kind of ['blur', 'focus']) box.addEventListener(kind, () => heard.push(kind))
    says(word)
    // Only a new start takes it out of the page then.
    expect(heard).toEqual(['blur', 'focus'])
    expect([there(), stopped(), document.activeElement === box]).toEqual([[], 1, true])
  },
)

test('the keyboard goes into a page with Tab, or by a press that the page itself was told of', async () => {
  show('a')
  const box = screen.getByLabelText('message')
  const { says } = await load('a', { now: true })
  Object.assign(frame('a'), { matches: (words: string) => words === ':hover' })
  const stays = async () => {
    await later(1000)
    const isThere = there().length === 1 && document.activeElement === frame('a')
    act(() => box.focus())
    return isThere
  }
  fireEvent.keyDown(box, { key: 'Tab' })
  takeFocus('a')
  says('taken')
  expect(await stays()).toBe(true)
  // The browser may tell of it first.
  takeFocus('a')
  says('pressed')
  expect(await stays()).toBe(true)
  // A key that came into the page looks like a press to the browser, with the mouse at rest there.
  takeFocus('a')
  await later(200)
  expect([there(), stopped(), document.activeElement === box]).toEqual([[], 1, true])
})

test('the mouse that rests on a page is no press, and a Tab among other keys no way in', async () => {
  show('a')
  const box = screen.getByLabelText('message')
  act(() => box.focus())
  await load('a', { now: true })
  Object.assign(frame('a'), { matches: () => true })
  isActive.mockReturnValue(false)
  for (const key of ['Tab', 'x']) fireEvent.keyDown(box, { key })
  takeFocus('a')
  expect([there(), stopped(), document.activeElement === box]).toEqual([[], 1, true])
})

test('a page that scrolls the chat is undone, and stopped the first time', async () => {
  const { container } = show('a')
  const { says } = await load('a', { now: true })
  container.scrollTop = 300
  says('moved')
  expect([container.scrollTop, stopped()]).toEqual([0, 1])
})

test('a page is asked once it has loaded, and heard from the first moment; the port may come after that', async () => {
  show('a')
  const { says } = await playFrame(frame('a'), { now: true }, ['port'])
  // It may hang still: its turn isn't over.
  expect(localStorage.getItem('score.page-starting')).toBe('/a')
  says('moved')
  expect(stopped()).toBe(1)
  cleanup()
  show('b')
  await playFrame(frame('b'), { now: true }, ['load', 'port'])
  expect(localStorage.getItem('score.page-starting')).toBeNull()
  await later(20_000)
  expect(there()).toEqual(['b'])
})

test('a page that plays the guard, or begins anew, is stopped', async () => {
  show('a')
  await load('a', { now: true })
  // From elsewhere it says nothing.
  act(() => void window.dispatchEvent(Object.assign(new Event('message'), { source: window, ports: [{}] }))) // prettier-ignore
  expect(stopped()).toBe(0)
  await playFrame(frame('a'), { now: true }, ['port'])
  expect([there(), stopped()]).toEqual([[], 1])
})

test('Escape in a page is for the large view only', async () => {
  const escaped = vi.fn()
  const { EscapeContext } = await import('./PageFrame.tsx')
  render(
    <EscapeContext value={escaped}>
      <PageFrame src="/a" title="a" />
    </EscapeContext>,
  )
  const { says } = await load('a', { now: true })
  says('escape')
  expect([escaped.mock.calls.length, there()]).toEqual([1, ['a']])
  cleanup()
  show('b')
  ;(await load('b', { now: true })).says('escape')
  expect([escaped.mock.calls.length, there()]).toEqual([1, ['b']])
})

test('a drawing starts in the same row as the pages, is given its SVG, and is a picture that nobody can go into', async () => {
  const sizes: unknown[] = []
  let broken = 0
  render(
    <>
      <PageFrame src="/a" title="a" />
      <DrawingFrame run="/b" svg="<svg/>" title="b" onSize={(size) => sizes.push(size)} onBroken={() => broken++} />
    </>,
  ) // prettier-ignore
  expect(there()).toEqual(['a'])
  await load('a', { now: true })
  expect(screen.getByRole('img', { name: 'b' }).contains(frame('b'))).toBe(true)
  expect(['src', 'sandbox', 'tabindex', 'aria-hidden'].map((one) => frame('b').getAttribute(one))).toEqual(['/api/drawing-frame', 'allow-scripts', '-1', 'true']) // prettier-ignore
  expect(localStorage.getItem('score.page-starting')).toBe('/b')
  const answers = { now: false }
  const { hello, says } = await load('b', answers)
  expect(hello).toBe('<svg/>')
  says({ width: 0, height: 5 })
  says({ width: 30, height: 15 })
  says('broken')
  expect([sizes, broken]).toEqual([[{ width: 30, height: 15 }], 1])
  // It paints and paints: gone, and the page is there again.
  await later(6000)
  expect([there(), screen.getByText('This drawing was stopped.').textContent !== '']).toEqual([['a'], true]) // prettier-ignore
})

test('a drawing that stopped all of Score is a stopped one when Score is loaded again', async () => {
  localStorage.setItem('score.page-starting', '/b')
  vi.resetModules()
  ;({ DrawingFrame } = await import('./DrawingFrame.tsx'))
  render(<DrawingFrame run="/b" svg="<svg/>" title="b" />)
  expect([there(), screen.getByText('This drawing was stopped.').textContent !== '']).toEqual([[], true]) // prettier-ignore
})
