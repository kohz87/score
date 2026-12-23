import type { Page } from '@playwright/test'
import type { Atom } from './alignment-geometry.ts'

// RT.U1-23: the rules every page keeps, read from the geometry of the page (alignment-geometry.ts). Each runs in the page and
// answers with sentences; an empty list is a page that stands on its lines.

/** In a card, everything begins on the card's columns (label and value) and what ends a row ends at its edge. */
export function checkCards(): string[] {
  const g = window.__lines
  const found: string[] = []
  const about = (a: Atom) => `“${g.words(a.el)}” ${a.left.toFixed(1)}`
  const near = (list: number[], value: number) => list.find((one) => Math.abs(one - value) <= 0.5)
  for (const card of g.cards()) {
    if (g.skipped(card, 'columns')) continue
    const box = card.getBoundingClientRect()
    const all = g.atoms(card).filter((a) => !g.skipped(a.el, 'columns'))
    const middle = (a: Atom) => Math.abs((a.left + a.right - box.left - box.right) / 2) <= 1
    const pad = Math.min(...all.map((a) => a.left)) - box.left
    const columns: { at: number; a: Atom }[] = []
    // Icons of several sizes in one column share its centre.
    const icon = (a: Atom) => a.kind !== 'text' && a.right - a.left <= 48
    for (const a of g.starts(all)) {
      // Something in the middle of its card (an empty state) stands on no column.
      if (middle(a) && a.left - box.left > 40) continue
      // What ends its line at the card's edge is that line's end, not a column.
      const line = Math.max(...all.filter((b) => g.beside(a, b)).map((b) => b.right))
      if (Math.abs(line - (box.right - pad)) <= 0.5 && a.left > box.left + box.width / 4) continue
      if (icon(a)) {
        const centre = (a.left + a.right) / 2
        const same = columns.find(
          (one) => icon(one.a) && Math.abs(centre - (one.a.left + one.a.right) / 2) <= 0.5,
        )
        // The widest icon says where the column begins.
        if (same && a.left < same.at) Object.assign(same, { at: a.left, a })
        if (same) continue
      }
      if (
        near(
          columns.map((one) => one.at),
          a.left,
        ) === undefined
      )
        columns.push({ at: a.left, a })
    }
    // An icon's column is known only when all its icons are.
    for (let i = columns.length - 1; i > 0; i--)
      if (columns.slice(0, i).some((one) => Math.abs(one.at - columns[i]!.at) <= 0.5))
        columns.splice(i, 1)
    if (columns.length > 2)
      found.push(
        `columns: ${g.name(card)} begins on ${columns.length}: ${columns.map((c) => about(c.a)).join(', ')}`,
      )
    else if (columns.length === 2 && Math.abs(columns[0]!.at - columns[1]!.at) < 15)
      found.push(
        `columns: ${g.name(card)} is off by a little: ${columns.map((c) => about(c.a)).join(', ')}`,
      )
    else if (columns.length === 2) {
      // The second column is one only where something stands before it on its line; else it is a part pushed in.
      const second = Math.max(...columns.map((one) => one.at))
      const held = all.some(
        (a) =>
          Math.abs(a.left - second) <= 0.5 &&
          all.some((b) => b.right <= a.left + 0.5 && g.beside(a, b)),
      )
      if (!held)
        found.push(
          `columns: ${g.name(card)} has a part pushed in: ${columns.map((c) => about(c.a)).join(', ')}`,
        )
    }

    const inner = box.right - (Math.min(...columns.map((one) => one.at)) - box.left)
    for (const a of g.ends(all))
      if (
        a.kind === 'box' &&
        !a.el.closest('td, th') &&
        g.pushed(a, all) &&
        Math.abs(a.right - inner) > 0.5 &&
        Math.abs(a.right - inner) < 24
      )
        found.push(
          `ends: ${g.name(card)}: “${g.words(a.el)}” ends ${(a.right - inner).toFixed(1)} from the edge of its card`,
        )
  }
  return found
}

/** Cards of one list have the same room inside, and their icons, titles and buttons are in line. */
export function checkLists(): string[] {
  const g = window.__lines
  const found: string[] = []
  const groups = new Map<string, Element[]>()
  for (const card of g.cards()) {
    if (g.skipped(card, 'lists')) continue
    const { left, width } = card.getBoundingClientRect()
    const key = `${Math.round(left)}:${Math.round(width)}`
    groups.set(key, [...(groups.get(key) ?? []), card])
  }
  for (const cards of groups.values()) {
    const stacked = cards.filter(
      (card) => !cards.some((other) => other !== card && other.contains(card)),
    )
    const insets = stacked.flatMap((card) => {
      const starts = g.starts(g.atoms(card))
      const first = Math.min(...starts.map((a) => a.left))
      const box = card.getBoundingClientRect()
      const centred = starts.every(
        (a) =>
          Math.abs((a.left + a.right - box.left - box.right) / 2) <= 1 && a.left - box.left > 40,
      )
      return starts.length && !centred ? [{ card, inset: first - box.left }] : []
    })
    const usual = insets[0]
    for (const one of insets.slice(1))
      if (usual && Math.abs(one.inset - usual.inset) > 0.5)
        found.push(
          `lists: ${g.name(one.card)} has ${one.inset.toFixed(1)} inside, ${g.name(usual.card)} above it ${usual.inset.toFixed(1)}`,
        )
  }
  // Rows of one kind: the second thing of each (its title after an icon) and the last button are in line.
  for (const list of document.querySelectorAll('body *')) {
    const kinds = new Map<string, Element[]>()
    for (const row of list.children) {
      if (!g.shown(row) || g.skipped(row, 'lists')) continue
      const kind = `${row.tagName}.${row.classList[0] ?? ''}`
      kinds.set(kind, [...(kinds.get(kind) ?? []), row])
    }
    for (const rows of kinds.values()) {
      if (rows.length < 2) continue
      const lines = rows.map((row) => {
        const box = row.getBoundingClientRect()
        const all = g.atoms(row).filter((a) => a.top < box.top + 40)
        const [icon, title] = [...all].sort((a, b) => a.left - b.left)
        const marked = icon && icon.kind !== 'text' && icon.right - icon.left <= 48 && title
        const last = g
          .ends(all)
          .find(
            (a) => a.el !== row && a.el.matches('button, a, [role="switch"]') && g.pushed(a, all),
          )
        // A tab with its icon over its word has everything in the middle.
        const centred = all.every((a) => Math.abs(a.left + a.right - box.left - box.right) <= 3)
        return {
          row,
          box,
          title: marked && !centred ? title.left - box.left : null,
          end: last ? box.right - last.right : null,
        }
      })
      for (const what of ['title', 'end'] as const) {
        const known = lines.filter((line) => line[what] !== null)
        const first = known[0]
        for (const line of known.slice(1)) {
          if (!first || Math.abs(line.box.width - first.box.width) > 1) continue
          const off = line[what]! - first[what]!
          if (Math.abs(off) > 0.5 && Math.abs(off) < 24)
            found.push(
              `lists: ${g.name(line.row)} “${g.words(line.row)}”: ${what} is ${off.toFixed(1)} out of line`,
            )
        }
      }
    }
  }
  return found
}

/** Things on one row share a centre, a baseline or their first line. */
export function checkRows(): string[] {
  const g = window.__lines
  const found: string[] = []
  for (const row of document.querySelectorAll('body *')) {
    const css = getComputedStyle(row)
    const flex = /flex/.test(css.display) && css.flexDirection.startsWith('row')
    if ((!flex && !/grid/.test(css.display)) || !g.shown(row) || g.skipped(row, 'rows')) continue
    // The page beside the rail is no line.
    if (row.querySelector('main')) continue
    const parts = [...row.children].flatMap((child) => {
      if (/absolute|fixed/.test(getComputedStyle(child).position)) return []
      const all = g.shown(child) ? g.atoms(child) : []
      // The first line of a tall tile is the line inside it.
      const inside = all.flatMap((a) =>
        a.kind === 'box' && a.bottom - a.top > 56 && g.atoms(a.el).length ? g.atoms(a.el) : [a],
      )
      const whole =
        g.painted(child) || child.matches('input, select, textarea')
          ? [child.getBoundingClientRect()]
          : all
      if (!inside.length || !whole.length) return []
      const top = Math.min(...whole.map((a) => a.top))
      const bottom = Math.max(...whole.map((a) => a.bottom))
      const first = [...inside].sort((a, b) => a.top - b.top)[0]!
      const line = inside.filter((a) => a.top < first.bottom - 4)
      const words = line.find((a) => a.baseline !== null)
      return [
        {
          child,
          top,
          bottom,
          middle: (top + bottom) / 2,
          first: (Math.min(...line.map((a) => a.top)) + Math.max(...line.map((a) => a.bottom))) / 2,
          // A field with its name over it: the field is its line.
          last: (inside.at(-1)!.top + inside.at(-1)!.bottom) / 2,
          baseline: words?.baseline ?? null,
          left: Math.min(...whole.map((a) => a.left)),
          right: Math.max(...whole.map((a) => a.right)),
        },
      ]
    })
    for (let i = 1; i < parts.length; i++) {
      const [a, b] = [parts[i - 1]!, parts[i]!]
      // Two tall parts are columns of the page, not a line.
      if (Math.min(a.bottom - a.top, b.bottom - b.top) > 120) continue
      if (b.left < a.right - 1 || Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) < 4)
        continue
      const near = (one: number | null, other: number | null) =>
        one !== null && other !== null && Math.abs(one - other) <= 1
      if (
        near(a.middle, b.middle) ||
        near(a.top, b.top) ||
        // Words beside a picture begin with it.
        (Math.max(a.bottom - a.top, b.bottom - b.top) > 80 && Math.abs(a.top - b.top) <= 6) ||
        near(a.first, b.first) ||
        near(a.baseline, b.baseline) ||
        near(a.first, b.middle) ||
        near(a.middle, b.first) ||
        near(a.last, b.middle)
      )
        continue
      // A button or an icon beside two lines stands in the middle of both.
      const middle = (one: (typeof parts)[number], from: typeof parts) => {
        const beside = from.filter(
          (o) => !flex || Math.min(o.bottom, one.bottom) - Math.max(o.top, one.top) > 0,
        )
        return (
          (Math.min(...beside.map((o) => o.top)) + Math.max(...beside.map((o) => o.bottom))) / 2
        )
      }
      const before = parts.filter((o) => o !== b && o.right <= b.left + 1)
      const after = parts.filter((o) => o !== a && o.left >= a.right - 1)
      if (near(b.middle, middle(b, before)) || near(a.middle, middle(a, after))) continue
      found.push(
        `rows: ${g.name(row)}: “${g.words(a.child)}” and “${g.words(b.child)}” are ${Math.abs(a.first - b.first).toFixed(1)} apart in height`,
      )
    }
  }
  return found
}

/** Things of one kind stand equally far apart. */
export function checkGaps(): string[] {
  const g = window.__lines
  const found: string[] = []
  const cards = new Set(g.cards())
  for (const parent of document.querySelectorAll('body *:not(svg, svg *)')) {
    if (parent.children.length < 3 || !g.shown(parent) || g.skipped(parent, 'gaps')) continue
    const kids = [...parent.children]
      .filter((child) => g.shown(child) && !/absolute|fixed/.test(getComputedStyle(child).position))
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.height > 1)
      // As they are seen: a page may show its cards in an order of its own.
      .sort((a, b) => Number(getComputedStyle(a.el).order) - Number(getComputedStyle(b.el).order))
    const gaps = new Map<string, { gap: number; el: Element }>()
    for (let i = 1; i < kids.length; i++) {
      const [a, b] = [kids[i - 1]!, kids[i]!]
      if (Math.abs(a.box.left - b.box.left) > 0.5) continue
      const kind = (el: Element) =>
        cards.has(el) ? 'card' : `${el.tagName}.${el.classList[0] ?? ''}`
      if (kind(a.el) !== kind(b.el)) continue
      const gap = b.box.top - a.box.bottom
      const usual = gaps.get(kind(a.el))
      if (!usual) gaps.set(kind(a.el), { gap, el: b.el })
      else if (Math.abs(usual.gap - gap) > 1)
        found.push(
          `gaps: ${g.name(b.el)} “${g.words(b.el)}” is ${gap.toFixed(1)} under the one above, others ${usual.gap.toFixed(1)}`,
        )
    }
  }
  return found
}

/** Nothing touches the edge of its box, no text is cut, nothing scrolls sideways, no empty box shows. */
export function checkEdges(): string[] {
  const g = window.__lines
  const found: string[] = []
  const page = document.documentElement
  if (page.scrollWidth > page.clientWidth) found.push(`edges: the page is ${page.scrollWidth} wide`)
  for (const el of document.querySelectorAll('body *')) {
    if (!g.shown(el) || g.skipped(el, 'edges')) continue
    const css = getComputedStyle(el)
    const box = el.getBoundingClientRect()
    if (el.matches('select') && css.appearance !== 'none')
      found.push(`edges: ${g.name(el)} has the browser’s own arrow`)
    const wide = el.scrollWidth - el.clientWidth
    if (wide > 1 && el.clientWidth > 0 && !el.matches('input, select')) {
      if (/auto|scroll/.test(css.overflowX))
        found.push(`edges: ${g.name(el)} scrolls sideways by ${wide}`)
      else if (/hidden|clip/.test(css.overflowX)) {
        const told = css.textOverflow === 'ellipsis' && !el.matches('button, label, h1, h2, h3, dt')
        if (!told && !el.closest('[title]'))
          found.push(`edges: ${g.name(el)} “${g.words(el)}” is cut by ${wide}`)
      }
    }
    if (el.matches('input, select, textarea, progress, meter, hr, iframe, canvas, img, svg, svg *'))
      continue
    if (!g.painted(el) || box.width < 40 || box.height < 12) continue
    const inside = g.atoms(el)
    const drawn = el.closest('[aria-label], [title], [aria-hidden="true"], [role="img"]')
    if (!inside.length && !el.querySelector('input, svg') && !drawn)
      found.push(
        `edges: ${g.name(el)} is an empty box of ${box.width.toFixed(0)} × ${box.height.toFixed(0)}`,
      )
    const round = parseFloat(css.borderTopLeftRadius) >= 6
    if (!round) continue
    for (const a of inside) {
      if (g.skipped(a.el, 'edges')) continue
      const room = a.kind === 'text' ? 4 : -0.5
      const over = Math.max(box.left - a.left, a.right - box.right) + room
      if (over > 0 && !/auto|scroll/.test(css.overflowX))
        found.push(
          `edges: “${g.words(a.el)}” stands ${(room - over).toFixed(1)} from the edge of ${g.name(el)}`,
        )
    }
  }
  return found
}

/** Where every page stands: the left edge and the middle of its title, the right edge, and the room between the title’s
    letters and the sentence under it. Workflows is a tool as wide as the window. */
const frames: Record<
  number,
  Record<'page' | 'tool', [number, number, number]> & { sentence: number }
> = {
  1440: { page: [158, 39.5, 1358], tool: [108, 39.5, 1408], sentence: 12.5 },
  1000: { page: [100, 35.5, 976], tool: [100, 35.5, 976], sentence: 12.5 },
  390: { page: [16, 29.5, 374], tool: [16, 29.5, 374], sentence: 14.5 },
}

/** The title, the sentence under it, and the left and right edge of the cards are where they are on every page. */
export async function checkFrame(page: Page, width: number, kind: 'page' | 'tool') {
  const frame = await page.evaluate(() => {
    const g = window.__lines
    const main = document.querySelector('main') ?? document.body
    const heading = [...main.querySelectorAll('h1')].find((el) => g.shown(el))
    const title = heading && g.atoms(heading)[0]
    if (!title) return null
    const cards = g.cards().filter((el) => main.contains(el) && !g.skipped(el, 'frame'))
    const boxes = cards.map((el) => el.getBoundingClientRect())
    const under = g
      .atoms(main)
      .filter((a) => a.top >= title.bottom && Math.abs(a.left - title.left) <= 1)
      .sort((a, b) => a.top - b.top)[0]
    return {
      left: title.left,
      middle: (title.top + title.bottom) / 2,
      sentence: under?.el.tagName === 'P' ? under.top - title.bottom : null,
      cards: boxes.length ? Math.min(...boxes.map((box) => box.left)) : null,
      right: boxes.length ? Math.max(...boxes.map((box) => box.right)) : null,
    }
  })
  if (!frame) return ['frame: the page has no title']
  const [left, middle, right] = frames[width]![kind]
  const found: string[] = []
  const off = (what: string, is: number | null, should: number) => {
    if (is !== null && Math.abs(is - should) > 1)
      found.push(`frame: ${what} at ${is.toFixed(1)}, on every page ${should}`)
  }
  off('the title begins', frame.left, left)
  off('the title’s middle', frame.middle, middle)
  if (kind === 'page') {
    off('the cards begin', frame.cards, left)
    off('the sentence under the title', frame.sentence, frames[width]!.sentence)
  }
  if (frame.right !== null && frame.right > right + 1)
    found.push(`frame: a card ends at ${frame.right.toFixed(1)}, pages end at ${right}`)
  return found
}
