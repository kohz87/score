import { pressPlaces, type Box, type Standing, type Why } from './press-places.ts'

/**
 * NEW LW-s12: the one guard of every request on the page. Answering one brings another under the pointer or the focus, from
 * the same chat, another chat or of another kind; a press that was meant for the first must not answer the second. Only
 * the browser knows what comes where, so the places are read from it (press-places.ts holds the rule).
 *
 * `data-settling` is the sign: what would ignore a press is drawn as such. A press counts by what its button looked like when
 * it began, however fast and often somebody presses: on one that looks ready it always counts.
 */

const PRESSABLE =
  'button, a[href], summary, label, select, input[type="checkbox"], input[type="radio"]'
/** The row to step with answers nothing, so it can always be pressed. */
const STEPS = '.bold-queue-row'

const drawn = new Map<Element, Omit<Standing, 'boxes'>>()
const places = pressPlaces()
/** What was drawn when the page was last looked at. */
let known = new Map<Element, string>()
let asked = false
/** When what is drawn last changed: its time counts from there, not from when it is looked at. */
let askedAt = 0
let frame = 0
let scrolled = false
let timer: ReturnType<typeof setTimeout> | undefined
let byKeyboard = false
/** Where a press began, and whether it could count then: the pointer or the key went down there. */
type Began = { id: string | null; ready: boolean; owner: Element | null }
let pointerBegan: Began | null = null
let keyBegan: Began | null = null
/** The press that goes on now. What it began on doesn't turn grey under it, or the browser would click what is around it. */
let pressing: Began | null = null
/** The request the last press was on, and the page it was made on. */
let lastOn: string | null = null
let page = ''
/** What was already said to ignore a press, once for each wait. */
const told = new Set<string>()
let voice: HTMLElement | null = null
let watching: MutationObserver | null = null
let listening = false

/** The element of the request that something on the page belongs to: the nearest one around it, also where one surrounds another. */
function ownerOf(from: EventTarget | null): Element | null {
  for (let at = from instanceof Element ? from : null; at; at = at.parentElement) {
    if (drawn.has(at)) return at
    if (at.matches(STEPS)) return null
  }
  return null
}
const idOf = (owner: Element | null) => (owner && drawn.get(owner)?.id) ?? null
const requestOf = (from: EventTarget | null) => idOf(ownerOf(from))

/** Out of the window nothing can be pressed; one without a size may still have something in it that has one. */
const outside = ({ top, bottom, left, right }: DOMRect) =>
  bottom > top &&
  right > left &&
  (bottom < 0 || right < 0 || top > window.innerHeight || left > window.innerWidth)

function boxOf(one: Element): Box {
  const { left, top, right, bottom } = one.getBoundingClientRect()
  // What waits lets the pointer through, to something around it. Anything else that is hit lies over it.
  const hit = document.elementFromPoint?.((left + right) / 2, (top + bottom) / 2)
  return { left, top, right, bottom, covered: !!hit && !one.contains(hit) && !hit.contains(one) }
}

/** Only what is in the window is measured whole, so a page with hundreds of requests costs no more than one with a few. */
function standing(): Standing[] {
  return [...drawn].map(([element, request]) => ({
    ...request,
    boxes: outside(element.getBoundingClientRect())
      ? []
      : [element, ...element.querySelectorAll(PRESSABLE)]
          .filter((one) => one.matches(PRESSABLE) && requestOf(one) === request.id)
          .map(boxOf),
  }))
}

/** Beside what waits, so that a dialog that is open doesn't silence it. */
function voiceBeside(element: Element) {
  const host = element.closest('dialog, [data-ui="bold"]') ?? document.body
  if (voice?.parentElement === host) return voice
  voice?.remove()
  voice = document.createElement('span')
  voice.className = 'bold-sr-only'
  voice.setAttribute('aria-live', 'polite')
  return host.appendChild(voice)
}
/** For who can't see that it is grey. */
function tell(id: string) {
  places.pressed(id, performance.now())
  const element = [...drawn].find(([, request]) => request.id === id)?.[0]
  if (told.has(id) || !element) return
  told.add(id)
  voiceBeside(element).replaceChildren('This has only just come here. Press again in a moment.')
}

function sign() {
  const now = performance.now()
  for (const id of told) if (!places.waits(id, now)) told.delete(id)
  for (const [element, { id }] of drawn) {
    const held = pressing?.ready && pressing.owner === element && pressing.id === id
    const waiting = !held && places.waits(id, now)
    if (element.hasAttribute('data-settling') !== waiting)
      element.toggleAttribute('data-settling', waiting)
    // It is there before it has something to say, or a screen reader may miss it.
    if (waiting && !told.has(id)) voiceBeside(element).replaceChildren()
  }
  clearTimeout(timer)
  const ends = places.ends(now)
  if (ends < Infinity) timer = setTimeout(sign, Math.max(1, Math.ceil(ends - now)))
}

function look(why: Why) {
  cancelAnimationFrame(frame)
  frame = 0
  scrolled = false
  const now = new Map([...drawn].map(([element, { id }]) => [element, id]))
  const same = now.size === known.size && [...now].every(([one, id]) => known.get(one) === id)
  known = now
  if (!same && page !== window.location.pathname) {
    page = window.location.pathname
    if (lastOn === null) places.forget()
  }
  places.look(
    asked && !same ? askedAt : performance.now(),
    standing(),
    byKeyboard ? requestOf(document.activeElement) : null,
    same ? why : 'requests',
    lastOn,
  )
  sign()
}
/** Before the next picture: what stands where is known as the person sees it. */
function soon() {
  if (!frame) frame = requestAnimationFrame(() => look(scrolled ? 'scroll' : 'layout'))
}

/**
 * What changed since the last picture counts too. With nothing changed the last picture is what the person saw: the page may
 * have been scrolled since, and that makes no button that looks ready ignore a press.
 */
function catchUp() {
  if (asked || frame) look(scrolled ? 'scroll' : 'layout')
}

/** Whether a press counts is read from the very mark that makes its request grey, so the two can't differ. */
function begin(owner: Element | null): Began {
  sign()
  const id = idOf(owner)
  const ready = !owner?.hasAttribute('data-settling')
  if (id !== null && !ready) {
    tell(id)
    sign()
  }
  return { id, ready, owner }
}
/** A press of the pointer or a key goes down. */
function goesDown(owner: Element | null): Began {
  pressing = null
  lastOn = idOf(owner)
  page = window.location.pathname
  return (pressing = begin(owner))
}
function letGo() {
  if (!pressing) return
  pressing = null
  sign()
}
/** The click comes right after the pointer or the key comes up. */
const comesUp = () => setTimeout(letGo)
/** What is pressed: what waits lets the pointer through to what is around it, so there it is found by its place. */
function pressedAt({ target, clientX: x, clientY: y }: PointerEvent): Element | null {
  let owner = ownerOf(target)
  if (!(target instanceof Element)) return owner
  for (const element of drawn.keys()) {
    if (!element.hasAttribute('data-settling') || !target.contains(element)) continue
    const { left, top, right, bottom } = element.getBoundingClientRect()
    if (x < left || x >= right || y < top || y >= bottom) continue
    if (!owner || owner.contains(element)) owner = element
  }
  return owner
}

function onPointerDown(event: PointerEvent) {
  byKeyboard = false
  catchUp()
  pointerBegan = goesDown(pressedAt(event))
}
function onClick(event: MouseEvent) {
  letGo()
  catchUp()
  const owner = ownerOf(event.target)
  const id = idOf(owner)
  if (id === null) return
  // A screen reader can press without a pointer or a key; then what counts is how it looks now.
  const began = (event.detail > 0 ? pointerBegan : keyBegan) ?? begin(owner)
  if (began.id === id && began.ready) return
  // Where it began has been told already; this one only came under it since.
  if (began.ready) tell(id)
  event.preventDefault()
  event.stopImmediatePropagation()
}
function onKeyDown(event: KeyboardEvent) {
  byKeyboard = true
  if (event.key !== 'Enter' && event.key !== ' ') return
  const target = event.target instanceof Element ? event.target : null
  const owner = target?.matches(PRESSABLE) ? ownerOf(target) : null
  // A key that is held down since before a request came answers nothing.
  if (event.repeat) {
    if (owner) event.preventDefault()
    return
  }
  catchUp()
  const began = goesDown(owner)
  keyBegan = owner && began
}
/** Space presses when it comes up, right after this. */
const onKeyUp = () =>
  setTimeout(() => {
    keyBegan = null
    letGo()
  })

function listen() {
  if (!listening) {
    listening = true
    // On the window and first: before anything on the page hears of it.
    window.addEventListener('click', onClick, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointerup', comesUp, true)
    window.addEventListener('pointercancel', comesUp, true)
    window.addEventListener('blur', () => {
      keyBegan = null
      letGo()
    })
    window.addEventListener('focusin', () => {
      // A key only presses what had the focus when it went down.
      keyBegan = null
      // While React is still drawing (`asked`) the look that comes right after it sees the focus too.
      if (drawn.size > 0 && !asked) look(frame && !scrolled ? 'layout' : 'scroll')
    })
  }
  if (watching || typeof MutationObserver === 'undefined') return
  watching = new MutationObserver(soon)
  watching.observe(document.body, {
    ...{ childList: true, subtree: true, characterData: true, attributes: true },
    attributeFilter: ['class', 'style', 'open', 'hidden'],
  })
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', soon)
}
function onScroll() {
  scrolled = true
  soon()
}
function changed() {
  if (asked) return
  asked = true
  askedAt = performance.now()
  queueMicrotask(() => {
    asked = false
    const same =
      known.size === drawn.size && [...drawn].every(([one, { id }]) => known.get(one) === id)
    if (!same) look('requests')
    if (drawn.size > 0 || !watching) return
    watching.disconnect()
    watching = null
    window.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', soon)
  })
}

/**
 * The ref of a request's element. `id` says which request it is, whichever list it is drawn in. `fresh`: it waits
 * wherever it comes.
 */
export const requestPlace =
  (id: string, fresh = false) =>
  (element: Element | null) => {
    if (!element) return
    drawn.set(element, { id, fresh })
    listen()
    changed()
    return () => {
      drawn.delete(element)
      changed()
    }
  }
