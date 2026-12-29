import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { requestPlace } from './press-guard.ts'

// NEW LW-s12 on the page itself: what the guard reads there, and which presses it lets through.

let now = 0
let scrolledBy = 0
const top = new Map<Element, number>()
const gone: (() => void)[] = []
beforeEach(() => {
  // Long after the test before.
  now += 10_000
  scrolledBy = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return new DOMRect(0, (top.get(this) ?? 0) - scrolledBy, 80, 40)
  })
})
afterEach(async () => {
  gone.splice(0).forEach((leave) => leave())
  await drawn()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})
/** The guard looks once React has drawn everything. */
const drawn = () => new Promise<void>((done) => queueMicrotask(() => queueMicrotask(done)))

function request(id: string, y: number) {
  const card = document.createElement('article')
  const button = card.appendChild(document.createElement('button'))
  const pressed = vi.fn()
  button.addEventListener('click', pressed)
  const to = (at: number) => [card, button].forEach((one) => top.set(one, at))
  to(y)
  document.body.append(card)
  const release = requestPlace(id)(card)!
  const leave = () => {
    release()
    card.remove()
  }
  gone.push(leave)
  const press = (detail = 1) =>
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))
  return { card, pressed, press, leave, to, button }
}
const grey = (card: Element) => card.hasAttribute('data-settling')

test('what comes under a place that another request left takes no press and shows it; what stands beside it does', async () => {
  const [first, next, beside] = [request('a', 0), request('b', 100), request('c', 300)]
  await drawn()
  first.leave()
  next.to(0)
  await drawn()
  now += 100
  expect([grey(next.card), grey(beside.card)]).toEqual([true, false])
  next.press()
  beside.press()
  expect(next.pressed).not.toHaveBeenCalled()
  expect(beside.pressed).toHaveBeenCalledTimes(1)
  // From the press that was ignored.
  now += 500
  next.press()
  expect(next.pressed).toHaveBeenCalledTimes(1)
})

test('a press counts by where it began: not on another request, and not while it was held back', async () => {
  const [first, next] = [request('a', 0), request('b', 100)]
  const down = (on: Element) =>
    on.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 }))
  await drawn()
  down(first.button)
  first.leave()
  next.to(0)
  await drawn()
  now += 600
  next.press(2)
  expect(next.pressed).not.toHaveBeenCalled()
  // It looks ready: the count of the clicks says nothing.
  down(next.button)
  next.press(3)
  expect(next.pressed).toHaveBeenCalledTimes(1)
})

test('a key counts by where it went down', async () => {
  const [first, next] = [request('a', 0), request('b', 100)]
  await drawn()
  const space = (type: string, on: Element) =>
    on.dispatchEvent(new KeyboardEvent(type, { key: ' ', bubbles: true, cancelable: true }))
  space('keydown', first.button)
  now += 600
  space('keyup', next.button)
  next.press(0)
  expect(next.pressed).not.toHaveBeenCalled()
  space('keydown', next.button)
  space('keyup', next.button)
  next.press(0)
  expect(next.pressed).toHaveBeenCalledTimes(1)
})

test('a press that is ignored is said once for each wait, in a place that is read politely', async () => {
  const [first, next] = [request('before', 0), request('after', 100)]
  await drawn()
  first.leave()
  next.to(0)
  await drawn()
  const voice = document.querySelector('[aria-live="polite"]')!
  expect(voice.textContent).toBe('')
  const said: string[] = []
  const watch = new MutationObserver(() => said.push(voice.textContent))
  watch.observe(voice, { childList: true })
  for (let n = 0; n < 3; n += 1) {
    next.press(0)
    await drawn()
  }
  watch.disconnect()
  expect(said).toEqual(['This has only just come here. Press again in a moment.'])
})

test('what a dialog lay over waits when the dialog goes, as if it had just come', async () => {
  const under = request('under', 0)
  await drawn()
  const over = request('over', 0)
  document.elementFromPoint = () => (over.card.isConnected ? over.button : under.button)
  await drawn()
  now += 5000
  await new Promise((done) => setTimeout(done, 50))
  over.leave()
  await drawn()
  expect(grey(under.card)).toBe(true)
  delete (document as Partial<Document>).elementFromPoint
})

test('of 200 requests only those in the window are measured whole', async () => {
  const measured = vi.spyOn(Element.prototype, 'querySelectorAll')
  for (let n = 0; n < 200; n += 1) request(`many-${n}`, n * 100)
  await drawn()
  expect(measured.mock.calls.length).toBeLessThanOrEqual(window.innerHeight / 100 + 1)
})

test('a ready row in a card that waits counts, and a row that waits in a ready card does not', async () => {
  const first = request('first', 0)
  const card = request('card', 100)
  const row = request('row', 200)
  card.card.append(row.card)
  await drawn()
  first.leave()
  card.to(0)
  await drawn()
  expect([grey(card.card), grey(row.card)]).toEqual([true, false])
  // The card reaches around its rows.
  top.set(card.card, 200)
  const down = (on: Element, clientY: number) =>
    on.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 5, clientY }))
  down(row.button, 205)
  row.press()
  expect(row.pressed).toHaveBeenCalledTimes(1)

  now += 5000
  const over = request('over', 400)
  await drawn()
  over.leave()
  row.to(400)
  top.set(card.card, 400)
  await drawn()
  expect([grey(card.card), grey(row.card)]).toEqual([false, true])
  // The pointer goes through what waits, to the card; the press is still the row’s, and lengthens its wait.
  now += 400
  down(card.card, 405)
  now += 200
  expect(grey(row.card)).toBe(true)
  row.press()
  expect(row.pressed).toHaveBeenCalledTimes(1)
})

test('a page scrolled right before the press makes no button that looks ready ignore it', async () => {
  request('a', 0)
  const next = request('b', 100)
  await drawn()
  // Another one comes where nothing stood; then the page is scrolled, and nobody has said so yet.
  request('c', 200)
  await drawn()
  // Past the picture that shows it.
  await new Promise((done) => setTimeout(done, 50))
  scrolledBy = 100
  expect(grey(next.card)).toBe(false)
  next.button.dispatchEvent(
    new MouseEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 }),
  )
  next.press()
  expect(next.pressed).toHaveBeenCalledTimes(1)
})

const down = (on: Element) =>
  on.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 }))

test('a request that goes and comes back counts at once, unless the last press was on it', async () => {
  for (const pressed of [false, true]) {
    now += 10_000
    const first = request('a', 0)
    await drawn()
    down(pressed ? first.button : document.body)
    first.leave()
    await drawn()
    now += 200
    const back = request('a', 0)
    await drawn()
    // A press on the card under the bell opens its chat, with the same request in it.
    expect(grey(back.card)).toBe(pressed)
    back.leave()
    await drawn()
  }
})

test('on another page, opened by a press beside the requests, everything counts at once', async () => {
  const home = window.location.pathname
  for (const onRequest of [false, true]) {
    now += 10_000
    const here = request(`here-${onRequest}`, 0)
    await drawn()
    down(onRequest ? here.button : document.body)
    window.history.pushState(null, '', `/b/other-${onRequest}`)
    here.leave()
    const there = request(`there-${onRequest}`, 0)
    await drawn()
    now += 100
    expect(grey(there.card)).toBe(onRequest)
    there.leave()
    await drawn()
  }
  window.history.replaceState(null, '', home)
})

test('a button that looked ready when the press began isn’t taken away from under it', async () => {
  const [first, next] = [request('a', 0), request('b', 100)]
  await drawn()
  first.leave()
  await drawn()
  now += 100
  for (const end of ['click', 'pointerup']) {
    down(next.button)
    // The page was scrolled, and only now says so.
    next.to(0)
    window.dispatchEvent(new Event('scroll'))
    await new Promise((done) => setTimeout(done, 50))
    // Grey lets the pointer through, so the browser would click what is around the button.
    expect(grey(next.card)).toBe(false)
    if (end === 'click') {
      next.press()
      expect(next.pressed).toHaveBeenCalledTimes(1)
    } else window.dispatchEvent(new Event('pointerup'))
    await new Promise((done) => setTimeout(done, 5))
    // Let go, it is like any other that came there.
    expect(grey(next.card)).toBe(true)
    now += 600
    if (end === 'click') {
      next.to(100)
      window.dispatchEvent(new Event('scroll'))
      await new Promise((done) => setTimeout(done, 50))
      const again = request('c', 0)
      await drawn()
      again.leave()
      await drawn()
      now += 100
    }
  }
})
