// NEW LW-s12: which requests on the page take no press yet. Pure: what stands where is read by press-guard.ts.

/** How long a request must have been under a place that another one just left before a press on it counts. */
export const SETTLE_MS = 500
/** Pressing on while it waits makes it wait longer, but never longer than this since it came there. */
export const LONGEST_MS = 1000

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
  /** Something lies over it, such as a dialog: nobody can see or press it there. */
  covered?: boolean
}
/** A request that is drawn, and everything on it that can be pressed. The same one can be drawn twice. */
export interface Standing {
  id: string
  boxes: readonly Box[]
  /** It comes over what the person is doing, so it waits wherever it comes. */
  fresh?: boolean
}
/** Why the page is looked at: a request came, went or changed; something else moved; or it was scrolled. */
export type Why = 'requests' | 'layout' | 'scroll'

/** Parts of a pixel are no other place. */
const NEAR = 0.5
const covers = (outer: Box, inner: Box) =>
  outer.left <= inner.left + NEAR &&
  outer.top <= inner.top + NEAR &&
  outer.right >= inner.right - NEAR &&
  outer.bottom >= inner.bottom - NEAR
const shared = (a: Box, b: Box): Box | null => {
  const box = {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  }
  return box.right > box.left && box.bottom > box.top ? box : null
}
const lately = (at: number, now: number) => now >= at && now - at < SETTLE_MS

function byId(standing: readonly Standing[]) {
  const all = new Map<string, Box[]>()
  for (const { id, boxes } of standing) all.set(id, [...(all.get(id) ?? []), ...boxes])
  return all
}

/**
 * The places of the whole page, whatever chat or kind a request is of. One waits when it comes where another one stood
 * less than the wait ago, and only that one. For keys the focus is such a place. A request that comes where nothing stood
 * counts at once.
 */
export function pressPlaces() {
  let stood: ReadonlyMap<string, readonly Box[]> = new Map()
  let left: { id: string; again: boolean; box: Box; at: number }[] = []
  let changedAt = -Infinity
  let focused: string | null = null
  let focusLeft = -Infinity
  const waiting = new Map<string, { at: number; until: number }>()
  const hold = (id: string, at: number) => waiting.set(id, { at, until: at + SETTLE_MS })
  const waits = (id: string, now: number) => {
    const wait = waiting.get(id)
    return wait !== undefined && now >= wait.at && now < wait.until
  }

  return {
    /**
     * `focus`: the request the keyboard is in, or null while it isn't the keyboard that is used. `on`: the one the last press
     * was on. If that one goes and comes back it waits, as any other; one that nobody pressed counts at once.
     */
    look(
      now: number,
      standing: readonly Standing[],
      focus: string | null,
      why: Why,
      on: string | null = null,
    ) {
      const here = byId(standing)
      if (why === 'requests') changedAt = now
      left = left.filter(({ at }) => lately(at, now))
      // What a change moves can move a moment after it.
      if (why === 'requests' || (why === 'layout' && lately(changedAt, now)))
        for (const [id, boxes] of stood)
          for (const box of boxes)
            if (!box.covered && !here.get(id)?.some((one) => covers(one, box)))
              left.push({ id, again: id === on && !here.has(id), box, at: now })

      for (const [id, boxes] of here) {
        const before = (stood.get(id) ?? []).filter((box) => !box.covered)
        const follows = boxes.some((box) =>
          left.some((place) => {
            const over = !box.covered && (place.id !== id || place.again) && shared(box, place.box)
            return over && !before.some((one) => covers(one, over))
          }),
        )
        if (follows) hold(id, now)
      }
      for (const { id, fresh } of standing) if (fresh && !stood.has(id)) hold(id, now)

      if (focused !== null && !here.has(focused)) focusLeft = now
      if (focus !== null && focus !== focused && lately(focusLeft, now)) hold(focus, now)
      focused = focus
      stood = here
      for (const [id, { at, until }] of waiting)
        if (!here.has(id) || now < at || now >= until) waiting.delete(id)
    },
    /** Another page was opened from beside the requests: what stood on the one before says nothing here. */
    forget() {
      left = []
      stood = new Map([...stood.keys()].map((id) => [id, []]))
    },
    /** Whether a press on it doesn't count yet. */
    waits,
    /** A press on one that waits: whoever presses again and again hasn't read it yet. */
    pressed(id: string, now: number) {
      const wait = waiting.get(id)
      if (wait && waits(id, now)) wait.until = Math.min(now + SETTLE_MS, wait.at + LONGEST_MS)
    },
    /** When the first of the waits that still run ends. */
    ends: (now: number) =>
      Math.min(...[...waiting].flatMap(([id, { until }]) => (waits(id, now) ? [until] : []))),
  }
}
