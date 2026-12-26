// RT.U1-23: what a page looks like in numbers. This runs in the page (`page.evaluate(installGeometry)`), and the checks of
// alignment-checks.ts read it from `window.__lines`. An atom is one thing a person sees: a line of text, an icon, or a box
// with a ground or an edge of its own. Padding nobody sees doesn't count, so an unfilled button stands where its word does.

export interface Atom {
  el: Element
  kind: 'text' | 'icon' | 'box'
  left: number
  right: number
  top: number
  bottom: number
  baseline: number | null
}

export interface Geometry {
  shown(el: Element): boolean
  /** Whether it has a ground or an edge of its own; `edge` is false for a line under or over a row. */
  painted(el: Element): boolean
  atoms(root: Element): Atom[]
  /** The atoms with nothing beside them on the left: where the lines of a card begin. */
  starts(atoms: Atom[]): Atom[]
  /** Whether two atoms share a line. */
  beside(a: Atom, b: Atom): boolean
  ends(atoms: Atom[]): Atom[]
  /** Something pushed to the end of its line: room before it, or a line of its own from edge to edge. */
  pushed(a: Atom, atoms: Atom[]): boolean
  /** Boxes that hold other things: cards, tiles, list rows with a ground, dialogs. */
  cards(): Element[]
  /** Whether a check leaves this element out (alignment-exceptions.ts). */
  skipped(el: Element, check: string): boolean
  name(el: Element): string
  words(el: Element): string
}

export interface Exception {
  selector: string
  checks?: string[]
  reason: string
}

declare global {
  interface Window {
    __lines: Geometry
  }
}

export function installGeometry(exceptions: Exception[]) {
  // Fields and quiet boxes are 4 to 5% darker or lighter than their card: from there on it is a ground that people see.
  const clear = (colour: string) =>
    colour === 'transparent' ||
    /[,/] ?0(\.0([0-3]\d*)?)?\)$/.test(colour.replace(/^rgb\(.*/, 'solid'))
  const styles = new Map<Element, CSSStyleDeclaration>()
  const style = (el: Element) => {
    let found = styles.get(el)
    if (!found) styles.set(el, (found = getComputedStyle(el)))
    return found
  }

  // Words only a screen reader has are clipped away.
  const clipped = new Map<Element, boolean>()
  const isClipped = (el: Element): boolean => {
    let found = clipped.get(el)
    if (found === undefined) {
      found =
        /inset\(50%\)/.test(style(el).clipPath) ||
        /^rect\(0/.test(style(el).clip) ||
        (el.parentElement !== null && isClipped(el.parentElement))
      clipped.set(el, found)
    }
    return found
  }

  const shown = (el: Element) => {
    // It has no box of its own, so `checkVisibility` calls it hidden; what is in it says for itself.
    if (style(el).display === 'contents') return true
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false
    if (isClipped(el)) return false
    const { width, height } = el.getBoundingClientRect()
    return !(width <= 1.5 && height <= 1.5 && style(el).overflow !== 'visible')
  }

  const edge = (el: Element, side: 'Left' | 'Right' | 'Top' | 'Bottom') => {
    const css = style(el)
    return (
      parseFloat(css[`border${side}Width`]) > 0 &&
      css[`border${side}Style`] !== 'none' &&
      !clear(css[`border${side}Color`])
    )
  }

  /** The first ground behind an element, so a ground of the same colour is not a box anyone sees. */
  const behind = (el: Element): string => {
    for (let at = el.parentElement; at; at = at.parentElement) {
      const ground = style(at).backgroundColor
      if (!clear(ground)) return ground
    }
    return ''
  }

  const painted = (el: Element) => {
    const css = style(el)
    if (edge(el, 'Left') && edge(el, 'Right')) return true
    if (/inset/.test(css.boxShadow) && !/0px 0px 0px 0px/.test(css.boxShadow)) return true
    if (css.backgroundImage !== 'none') return true
    return !clear(css.backgroundColor) && css.backgroundColor !== behind(el)
  }

  const pen = document.createElement('canvas').getContext('2d')!
  const ascents = new Map<string, number>()
  const ascent = (el: Element) => {
    const { fontStyle, fontWeight, fontSize, fontFamily } = style(el)
    const font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`
    let found = ascents.get(font)
    if (found === undefined) {
      pen.font = font
      ascents.set(font, (found = pen.measureText('x').fontBoundingBoxAscent))
    }
    return found
  }

  const skipped = (el: Element, check: string) =>
    exceptions.some(
      ({ selector, checks }) => (!checks || checks.includes(check)) && el.closest(selector),
    )

  const leaf = 'input, select, textarea, img, svg, canvas, video, iframe, progress, meter, hr'

  /** What a box that scrolls or cuts lets through. */
  type Seen = { left: number; right: number }

  const collect = (el: Element, into: Atom[], root: boolean, seen: Seen) => {
    if (!shown(el)) return
    const css = style(el)
    if (!root && (css.position === 'absolute' || css.position === 'fixed')) return
    const box = el.getBoundingClientRect()
    if (!root && css.overflowX !== 'visible')
      seen = { left: Math.max(seen.left, box.left), right: Math.min(seen.right, box.right) }
    const add = (kind: Atom['kind'], rect: DOMRect, baseline: number | null = null) => {
      const { top, bottom } = rect
      const [left, right] = [Math.max(rect.left, seen.left), Math.min(rect.right, seen.right)]
      if (right - left > 0.5 && bottom - top > 0.5)
        into.push({ el, kind, left, right, top, bottom, baseline })
    }
    if (el.matches('input, select, textarea') && !painted(el)) {
      // A field nobody sees the edge of is its words.
      const half = parseFloat(css.fontSize) * 0.6
      const middle = (box.top + box.bottom) / 2
      const left = box.left + parseFloat(css.paddingLeft) + parseFloat(css.borderLeftWidth)
      const line = new DOMRect(left, middle - half, box.right - left, half * 2)
      return add('text', line, middle - half + ascent(el))
    }
    if (el.matches(leaf)) return add(el.matches('svg, img') ? 'icon' : 'box', box)
    // The ground of the chosen row of a list lies around its words, not under them.
    const chosen =
      el.matches('[aria-selected="true"], [aria-current]') &&
      ![...el.parentElement!.children].some((other) => other !== el && painted(other))
    if (!root && painted(el) && !chosen) return add('box', box)
    for (const node of el.childNodes) {
      if (node instanceof Element) collect(node, into, false, seen)
      else if (node.nodeType === Node.TEXT_NODE && node.textContent!.trim()) {
        // The browser's own triangle stands before the words of a summary.
        const marked = css.display === 'list-item' && el.matches('summary')
        const range = document.createRange()
        range.selectNodeContents(node)
        let line: DOMRect | null = null
        let first = marked
        const close = () => {
          if (!line) return
          if (first) line = new DOMRect(box.left, line.top, line.right - box.left, line.height)
          first = false
          add('text', line, line.top + ascent(el))
        }
        for (const rect of range.getClientRects()) {
          if (rect.width < 0.5) continue
          if (line && Math.abs(line.top - rect.top) < 2) {
            const left = Math.min(line.left, rect.left)
            const right = Math.max(line.right, rect.right)
            line = new DOMRect(left, line.top, right - left, line.height)
          } else {
            close()
            line = rect
          }
        }
        close()
      }
    }
  }

  const atoms = (root: Element) => {
    const all: Atom[] = []
    collect(root, all, true, { left: -Infinity, right: Infinity })
    return all
  }

  const beside = (a: Atom, b: Atom) => {
    const shared = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    return shared > 0.3 * Math.min(a.bottom - a.top, b.bottom - b.top)
  }

  const cards = () =>
    [...document.querySelectorAll('body *')].filter((el) => {
      if (el.matches(leaf) || !shown(el) || !painted(el)) return false
      const { width, height } = el.getBoundingClientRect()
      return width >= 200 && height >= 44 && parseFloat(style(el).borderTopLeftRadius) >= 8
    })

  const words = (el: Element) =>
    (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 36)

  const name = (el: Element) => {
    const first = (at: Element) =>
      at.id
        ? `#${at.id}`
        : `${at.tagName.toLowerCase()}${[...at.classList].map((one) => `.${one}`).join('')}`
    const own = first(el)
    return el.classList.length || el.id || !el.parentElement
      ? own
      : `${first(el.parentElement)} > ${own}`
  }

  window.__lines = {
    shown,
    painted,
    atoms,
    beside,
    starts: (all) =>
      all.filter(
        (a) =>
          !all.some(
            (b) =>
              beside(a, b) &&
              // Faces of a group lie a little over each other.
              (b.right <= a.left + 0.5 ||
                (a.kind !== 'text' && b.left < a.left - 2 && b.right < a.right - 2)),
          ),
      ),
    ends: (all) => all.filter((a) => !all.some((b) => b.left >= a.right - 0.5 && beside(a, b))),
    pushed: (a, all) => {
      const before = all.filter((b) => b !== a && b.right <= a.left + 0.5 && beside(a, b))
      if (before.length) return a.left - Math.max(...before.map((b) => b.right)) > 24
      const others = all.filter((b) => b !== a)
      return a.left <= Math.min(...others.map((b) => b.left)) + 0.5 && a.right - a.left > 200
    },
    cards,
    skipped,
    name,
    words,
  }
}
