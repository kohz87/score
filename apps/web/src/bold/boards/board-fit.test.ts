import { expect, test } from 'vitest'
import { fitOf, fitted, NO_FIT, type Lines } from './board-fit.ts'
import { modelOf } from './board-model.ts'
import { testCard, TestBoard } from './board-test-server.ts'
import { viewOf } from './board-view.ts'
import { linesOf } from './export-svg.ts'

/** Every letter is 7 wide, and a line is 20 high; a word that is too long is broken. */
const letters = {
  widest: (text: string) => Math.max(...text.split(/\s+/).map((word) => word.length * 7)),
  high: (texts: readonly Lines[]) =>
    texts.map(({ text, width }) => {
      const room = { width, most: Infinity, bold: false }
      return linesOf(text, room, (one) => one.length * 7).seen.length * 20
    }),
}
const fit = fitOf(letters)
const LONG = 'word '.repeat(60).trim()

function boardWith(...texts: string[]) {
  const server = new TestBoard()
  const cards = texts.map((text) => testCard({ text }))
  for (const item of cards) server.act({ type: 'add', item })
  return { view: viewOf(modelOf(server.read())), cards }
}

test('a card is as high as its text needs, a short text leaves it as it is, and what didn’t change is the same object', () => {
  const { view, cards } = boardWith('Short', LONG)
  const known = new WeakMap()
  const first = fitted(view, fit, null, known)
  const [short, long] = cards.map(({ id }) => first.byId.get(id)!)
  expect(short).toBe(view.byId.get(cards[0]!.id))
  // 160 of room take 4 words, so 15 lines of 20, the edges and the author.
  expect(long!.h).toBe(20 + 16 + 300)
  expect(fitted(view, fit, null, known).byId.get(long!.id)).toBe(long)
  expect(first.items.find(({ item }) => item.id === long!.id)!.item).toBe(long)
  expect(fitted(view, NO_FIT, null)).toBe(view)
})

test('while a text is typed its card grows with it, also for an empty last line, and gets its own height back', () => {
  const { view, cards } = boardWith('Short')
  const id = cards[0]!.id
  const high = (text: string) => fitted(view, fit, { id, text }, new WeakMap()).byId.get(id)!.h
  expect(high('a\nb')).toBe(80)
  expect(high('a\nb\n')).toBe(36 + 60)
  expect(high(LONG)).toBe(336)
  expect(high('')).toBe(80)
})

test('a word can’t be cut by pulling, unless it is longer than a new card; a text beyond 4,000 is scrolled', () => {
  const narrow = (text: string) => fit.narrow(testCard({ text }))
  expect(narrow('A responsibility')).toBe(14 * 7 + 20)
  expect(narrow('https://example.com/a/very/long/address')).toBe(170)
  expect(narrow('')).toBe(60)
  expect(fit.high(testCard({ text: 'a\n'.repeat(1_000) }), 180)).toBe(4_000)
})
