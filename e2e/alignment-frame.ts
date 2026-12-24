import type { Page } from '@playwright/test'

// RT.U1-31: where a page stands at every width: the air over its title, the frame, and lines short enough to read.

/** `page`: a title of its own at the top of the frame. `under`: in the frame, under a way back. `settings`: beside the list
    of sections. `tool`: as wide as the window, its title in the middle of a low bar. */
export type FrameKind = 'page' | 'under' | 'settings' | 'tool'

const RAIL = 76

/** The owner's numbers (2026-12-23), not read from the styles: 44, 28 and 20px over a title, and a frame of 1200px up to a
    window of 1440px, 1640px at 1920px and never over 1760px. */
export function frameAt(width: number) {
  const phone = width <= 600
  const top = phone ? 20 : width < 900 ? 28 : 44
  const button = width < 900 ? 44 : 40
  const side = phone ? 16 : width <= 1180 ? 24 : 40
  const room = width - (phone ? 0 : RAIL)
  const widest = Math.min(1760, Math.max(1200, 1200 + ((width - 1440) * 440) / 480))
  const frame = Math.min(widest, room - 2 * side)
  const left = width - room + (room - frame) / 2
  const bar = phone ? 60 : width <= 1180 ? 72 : 80
  const inset = phone ? 16 : width <= 1180 ? 24 : 32
  return {
    top,
    // A line of 28px letters stands half a pixel over the middle of its box.
    page: { left, right: left + frame, middle: top + button / 2 - 0.5 },
    tool: { left: width - room + inset, right: width - inset, middle: bar / 2 - 0.5 },
    /** Between the title’s letters and the sentence under it. */
    sentence: width < 900 ? 14.5 : 12.5,
  }
}

/** The title, the sentence under it, and the left and right edge of the cards are where they are on every page. */
export async function checkFrame(page: Page, width: number, kind: FrameKind) {
  const at = await page.evaluate(() => {
    const g = window.__lines
    const main = document.querySelector('main') ?? document.body
    const heading = [...main.querySelectorAll('.setmain h2, h1')].find(
      (el) => g.shown(el) && !el.closest('.setnav'),
    )
    const title = heading && g.atoms(heading)[0]
    if (!title) return null
    const cards = g.cards().filter((el) => main.contains(el) && !g.skipped(el, 'frame'))
    const boxes = cards.map((el) => el.getBoundingClientRect())
    const under = g
      .atoms(main)
      .filter((a) => a.top >= title.bottom && Math.abs(a.left - title.left) <= 1)
      .sort((a, b) => a.top - b.top)[0]
    const own = main.querySelector('.page, .bold-page')?.getBoundingClientRect()
    // The bar of a tool: the nearest box around the title with a line under it.
    let bar = heading.parentElement
    while (bar && bar !== main && !parseFloat(getComputedStyle(bar).borderBottomWidth))
      bar = bar.parentElement
    const line = bar && bar !== main ? bar.getBoundingClientRect() : null
    return {
      left: title.left,
      middle: (title.top + title.bottom) / 2,
      sentence: under?.el.tagName === 'P' ? under.top - title.bottom : null,
      cards: boxes.length ? Math.min(...boxes.map((box) => box.left)) : null,
      right: boxes.length ? Math.max(...boxes.map((box) => box.right)) : null,
      page: own ? { left: own.left, right: own.right, top: own.top + scrollY } : null,
      bar: line && { middle: (line.top + line.bottom) / 2, height: line.height },
    }
  })
  if (!at) return ['frame: the page has no title']
  const frame = frameAt(width)
  const should = kind === 'tool' ? frame.tool : frame.page
  const found: string[] = []
  const off = (what: string, is: number | null | undefined, wanted: number) => {
    if (is !== null && is !== undefined && Math.abs(is - wanted) > 1)
      found.push(`frame: ${what} at ${is.toFixed(1)}, on every page ${wanted.toFixed(1)}`)
  }
  if (kind !== 'tool') off('the page begins under the edge', at.page?.top, frame.top)
  if (kind === 'page' || kind === 'under') {
    off('the frame begins', at.page?.left, should.left)
    off('the frame ends', at.page?.right, should.right)
  }
  // On a tablet and a phone the sections of Settings stand over its title.
  if (kind !== 'under' && (kind !== 'settings' || width > 900))
    off('the title’s middle', at.middle, should.middle)
  if (kind === 'page' || kind === 'tool') off('the title begins', at.left, should.left)
  if (kind === 'page') {
    off('the cards begin', at.cards, should.left)
    off('the sentence under the title', at.sentence, frame.sentence)
  }
  if (kind === 'tool' && width > 600 && at.bar)
    off('the middle of the bar', at.bar.middle, should.middle + 0.5)
  if (kind !== 'settings' && at.right !== null && at.right > should.right + 1)
    found.push(`frame: a card ends at ${at.right.toFixed(1)}, pages end at ${should.right}`)
  return found
}

/** Nothing sideways, and no line of running text longer than 75 letters. Runs in the page. */
export function checkReach(): string[] {
  const found: string[] = []
  const root = document.documentElement
  if (root.scrollWidth > root.clientWidth)
    found.push(`reach: the page is ${root.scrollWidth - root.clientWidth}px wider than the window`)
  // Paragraphs of a page, and the hints under options and fields, also in a dialog.
  const running =
    'main :is(.page, .bold-page) p, .small.muted, .setrow-text > span, .rules-option small, .bold-rj-hint, ' +
    '.bold-start-voters-copy, .start-ack, .bold-agent-summary-text'
  for (const p of document.querySelectorAll(running)) {
    if (!p.checkVisibility() || p.closest('.bold-wfp-tool, pre, .cm-editor, .chat-markdown'))
      continue
    // Letters until the text goes down a line; the longest line counts.
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    let letters = 0
    let longest = 0
    let bottom: number | null = null
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      for (const word of node.textContent!.matchAll(/\S+\s*/g)) {
        range.setStart(node, word.index)
        range.setEnd(node, word.index + word[0].trimEnd().length)
        const box = range.getClientRects()[0]
        if (!box || (box.width <= 1 && box.height <= 1)) continue
        bottom ??= box.bottom
        if (box.top >= bottom - 1) {
          letters = 0
          bottom = box.bottom
        }
        letters += word[0].length
        longest = Math.max(longest, letters - 1)
      }
    // In a card of Settings, of an agent's page, of a connector or where one chooses the main agent a sentence goes to the card's edge: checkFilled.
    if (
      longest > 75 &&
      !p.closest(
        '.setmain:not([data-section-page] *), .bold-agent-section, .bold-home-choose, .bold-connectors :is(.card, .bold-connector-form)',
      )
    )
      found.push(`reach: a line of ${longest} letters: “${p.textContent!.slice(0, 40)}”`)
  }
  return found
}

/** In a card of Settings, of a connector and on an agent's page (owner, 2026-12-24): a sentence that takes two lines uses the width there is,
    and a tile that is alone in its row takes the whole row. Runs in the page. */
export function checkFilled(): string[] {
  const found: string[] = []
  const room = (el: Element) => {
    const style = getComputedStyle(el)
    return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  }
  for (const p of document.querySelectorAll(
    ':is(.setmain, .bold-agent-section, .bold-home-choose, .bold-connectors :is(.card, .bold-connector-form)) :is(p, .small.muted)',
  )) {
    // The Customizer is a tool as wide as the frame: its sentences keep the length of running text.
    if (!p.checkVisibility() || !p.parentElement || p.closest('[data-section-page]')) continue
    const most = parseFloat(getComputedStyle(p).maxWidth)
    const box = p.getBoundingClientRect()
    const range = document.createRange()
    range.selectNodeContents(p)
    const lines = new Set([...range.getClientRects()].map((line) => Math.round(line.top / 8)))
    if (lines.size > 1 && Math.abs(box.width - most) <= 1 && room(p.parentElement) - box.width > 40)
      found.push(`filled: “${p.textContent!.slice(0, 40)}” breaks at ${box.width.toFixed(0)}px`)
  }
  for (const row of document.querySelectorAll('.bold-agent-section > div')) {
    const tiles = [...row.children].filter((el) => el.checkVisibility())
    if (getComputedStyle(row).display !== 'grid' || tiles.length !== 1) continue
    const empty = room(row) - tiles[0]!.getBoundingClientRect().width
    if (empty > 1) found.push(`filled: a tile alone leaves ${empty.toFixed(0)}px of its row empty`)
  }
  return found
}

/** What an empty page says stands in the middle of the room that is left under its head. Runs in the page. */
export function checkEmpty(): string[] {
  const found: string[] = []
  const phoneBar = document.querySelector('.bold-tabbar')?.getBoundingClientRect().height ?? 0
  for (const el of document.querySelectorAll(
    ".page-empty, .board-note, .apps-page > [role='alert']",
  )) {
    const box = el.getBoundingClientRect()
    const inside = document.createRange()
    inside.selectNodeContents(el)
    const said = inside.getBoundingClientRect()
    const across = (said.left + said.right - box.left - box.right) / 2
    const down = (said.top + said.bottom - box.top - box.bottom) / 2
    if (Math.abs(across) > 1 || Math.abs(down) > 1)
      found.push(
        `empty: “${el.textContent}” is ${across.toFixed(1)}, ${down.toFixed(1)} off its middle`,
      )
    const left = innerHeight - phoneBar - box.bottom
    if (left < 0 || left > 60) found.push(`empty: its room ends ${left.toFixed(1)} above the foot`)
  }
  return found
}
