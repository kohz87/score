/**
 * Signs that somebody is at this page: an open window alone isn't one, nor is a page that scrolls or sets a focus by itself.
 * The browser also tells of a pointer that rests while the page moves under it, so a move counts only from one place to another.
 */
type Listener = (isMove: boolean) => void
const listeners = new Set<Listener>()
let last = -Infinity
let place: string | null = null

function tell(isMove: boolean) {
  if (document.visibilityState !== 'visible') return
  last = Date.now()
  for (const listener of [...listeners]) listener(isMove)
}
if (typeof window !== 'undefined') {
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchmove'])
    window.addEventListener(type, () => tell(false), { capture: true, passive: true })
  window.addEventListener(
    'pointermove',
    ({ screenX, screenY }) => {
      const was = place
      place = `${screenX} ${screenY}`
      if (was !== null && was !== place) tell(true)
    },
    { capture: true, passive: true },
  )
  // The window's own focus: that of something in it doesn't come this far.
  window.addEventListener('focus', () => tell(true))
}

export function onPerson(listener: Listener): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

const JUST_NOW_MS = 1_000
/** Whoever pressed a moment ago opened what stands here now. */
export const wasHereJustNow = () => Date.now() - last < JUST_NOW_MS
