import {
  BOARD_CHANGES_PER_STEP,
  BOARD_TEXT_MAX,
  BoardNewItemSchema,
  compareBoardLayers,
} from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  clipOf,
  clipText,
  freshClip,
  middleOf,
  noteOf,
  pastedOf,
  readClip,
  TEXT_CUT,
  writeClip,
} from './board-clip.ts'
import { allOf, kept, only, reachedBy, standing, toggled } from './board-choice.ts'
import { PLACE_MAX } from './board-geometry.ts'
import { addedTogether, placedAround, seenFirst, sideBySide } from './board-group.ts'
import { modelOf } from './board-model.ts'
import { testCard, TestBoard, testId, testImage } from './board-test-server.ts'
import { viewOf } from './board-view.ts'

// U2-8d: what goes through the clipboard comes back as the same cards with their connections, and anything else that lies there
// is text or a file, never a card.

const place = fc.oneof(fc.nat(PLACE_MAX), fc.nat(600))
const cards = fc.array(
  fc.record({
    ...{
      x: place,
      y: place,
      w: fc.integer({ min: 20, max: 4_000 }),
      h: fc.integer({ min: 20, max: 900 }),
    },
    ...{
      kind: fc.constantFrom('sticky' as const, 'box' as const, 'frame' as const, 'image' as const),
    },
    text: fc.string({ unit: 'binary', maxLength: 60 }),
  }),
  { minLength: 1, maxLength: 12 },
)
const boards = fc
  .record({
    cards,
    ends: fc.array(fc.tuple(fc.nat(11), fc.nat(11)), { maxLength: 15 }),
    some: fc.nat(),
  })
  .map(({ cards: drawn, ends, some }) => {
    const server = new TestBoard()
    const ids = drawn.map(({ x, y, w, kind, text }) => {
      const item = kind === 'image' ? testImage({ x, y }) : testCard({ x, y, w, kind })
      server.act({ type: 'add', item: BoardNewItemSchema.parse({ ...item, text }) })
      return item.id
    })
    for (const [a, b] of ends) {
      const [from, to] = [ids[a % ids.length]!, ids[b % ids.length]!]
      if (from !== to) server.act({ type: 'connect', id: testId(), from, to })
    }
    const chosen = new Set(ids.filter((_, at) => at === 0 || (some >> at) % 2 === 1))
    return { server, chosen }
  })

test('cards with the connections between them go through the clipboard to any board, as new ones that look the same', () => {
  fc.assert(
    fc.property(boards, place, place, ({ server, chosen }, x, y) => {
      const view = viewOf(modelOf(server.read()))
      const clip = clipOf(view, chosen)
      const read = readClip(writeClip(clip))!
      expect(read).toEqual(clip)
      const other = new TestBoard('board-2')
      const fresh = freshClip(read, { x, y }, [])
      const model = addedTogether(modelOf(other.read()), fresh)
      const { status } = { status: other.send(model.waiting).results.map((one) => one.status) }
      expect(new Set(status)).toEqual(new Set(['applied']))

      const old = [...server.copy.items.values()].filter(({ id }) => chosen.has(id))
      expect(other.copy.items.size).toBe(old.length)
      // In the order in which Copy lists them; the frames may have been added in another one.
      const made = fresh.cards.map(({ id }) => other.copy.items.get(id)!)
      expect(made).toHaveLength(old.length)
      expect(made.some(({ id }) => server.copy.items.has(id))).toBe(false)
      // As a whole it was moved, and nothing else about it is another.
      const [first] = clip.cards
      const by = { x: made[0]!.x - first!.x, y: made[0]!.y - first!.y }
      const looks = ({ kind, w, h, colour, text, image }: (typeof made)[number]) => ({
        ...{ kind, w, h, colour, text, image },
      })
      clip.cards.forEach((card, at) => {
        expect(looks(made[at]!)).toEqual(looks(server.copy.items.get(card.id)!))
        expect(made[at]).toMatchObject({ x: card.x + by.x, y: card.y + by.y })
      })
      const nth = new Map(clip.cards.map(({ id }, at) => [id, at]))
      const newNth = new Map(made.map(({ id }, at) => [id, at]))
      const inside = [...server.copy.links.values()].filter(
        ({ from, to }) => chosen.has(from) && chosen.has(to),
      )
      expect(
        [...other.copy.links.values()]
          .map((l) => `${newNth.get(l.from)} ${newNth.get(l.to)}`)
          .sort(),
      ).toEqual(inside.map((l) => `${nth.get(l.from)} ${nth.get(l.to)}`).sort())
      // Cards that aren't frames lie on one another as before.
      const loose = (from: Iterable<(typeof made)[number]>) =>
        [...from]
          .filter(({ kind }) => kind !== 'frame')
          .sort(compareBoardLayers)
          .map((one) => JSON.stringify(looks(one)))
      expect(loose(made)).toEqual(loose(old))
    }),
    { numRuns: 200 },
  )
})

test('what Copy didn’t write is never read as cards', () => {
  const good = { score: 'board', cards: [testCard()], links: [] }
  expect(readClip(JSON.stringify(good))).not.toBeNull()
  const [card] = good.cards
  const by = { kind: 'agent', id: 'builder', name: 'builder' }
  const wrong: unknown[] = [
    ...[
      null,
      1,
      'x',
      [],
      {},
      { ...good, score: 'other' },
      { ...good, more: 1 },
      { ...good, cards: [] },
    ],
    ...[
      { ...good, cards: 'x' },
      { ...good, links: null },
      { ...good, cards: [card, card] },
    ],
    ...[
      { by },
      { layer: 9 },
      { x: -1 },
      { x: 0.5 },
      { w: 9_000 },
      { colour: 'red' },
      { kind: 'x' },
    ].map((more) => ({
      ...good,
      cards: [{ ...card, ...more }],
    })),
    { ...good, cards: [{ ...card, text: 'x'.repeat(BOARD_TEXT_MAX + 1) }] },
    {
      ...good,
      cards: [{ ...testImage(), image: { mediaId: 'https://x.example/a.png', w: 16, h: 9 } }],
    },
    { ...good, cards: [{ ...testImage(), h: 480 }] },
    { ...good, links: [{ from: card!.id, to: 'x' }] },
    { ...good, cards: Array.from({ length: BOARD_CHANGES_PER_STEP + 1 }, () => testCard()) },
  ]
  for (const one of wrong)
    expect(readClip(JSON.stringify(one)), JSON.stringify(one)?.slice(0, 200)).toBeNull()
  fc.assert(
    fc.property(fc.oneof(fc.string(), fc.json()), (raw) => {
      expect(readClip(raw)).toBeNull()
      const text = 'plain'
      expect(pastedOf({ own: raw, files: [], text, html: '' })).toEqual({ kind: 'text', text })
    }),
  )
  // Connections of cards that aren't in it are left out, and so is one from a card to itself or a second one.
  const [a, b] = [testCard(), testCard()]
  const ends = [
    [a, b],
    [a, b],
    [a, a],
    [a, testCard()],
  ].map(([from, to]) => ({ from: from!.id, to: to!.id }))
  expect(readClip(JSON.stringify({ ...good, cards: [a, b], links: ends }))!.links).toEqual([
    ends[0],
  ])
})

test('of what a paste brings the best is taken: own cards, then files, then the plain text', () => {
  const file = new File(['x'], 'image.png', { type: 'image/png' })
  const own = writeClip({ cards: [testCard()], links: [] })
  const none = { own: '', files: [], text: '', html: '' }
  const kind = (more: object) => pastedOf({ ...none, ...more })?.kind ?? null
  expect(kind({ own, files: [file], text: 'x', html: '<b>x</b>' })).toBe('cards')
  expect(kind({ files: [file] })).toBe('files')
  // Copied in a browser; in a list of files; in an office program.
  expect(kind({ files: [file], html: '<img src="https://x.example/a.png">' })).toBe('files')
  expect(kind({ files: [file], text: 'plan.png' })).toBe('files')
  expect(kind({ files: [file], text: 'A1\tB1', html: '<table></table>' })).toBe('text')
  expect(kind({})).toBeNull()
  expect(kind({ text: ' \n ' })).toBeNull()
  // A picture that is only an address in some HTML isn't fetched.
  expect(kind({ html: '<img src="https://x.example/a.png" onerror="alert(1)">' })).toBeNull()
  const html = '<style>p{}</style><p>One</p><p>Two <b>bold</b></p><script>alert(1)</script>'
  const read = pastedOf({ ...none, html })
  expect(read?.kind === 'text' && noteOf(read.text)!.card.text).toBe('One\nTwo bold')
})

test('pasted text is a sticky with that text, cut at the limit and never inside a letter', () => {
  fc.assert(
    fc.property(fc.string({ unit: 'binary', maxLength: 80 }), fc.nat(60), (piece, times) => {
      const text = piece.repeat(times)
      const note = noteOf(text)
      const clean = text.replaceAll('\0', '').replace(/\r\n?/g, '\n').trim()
      if (!clean) {
        expect(note).toBeNull()
        return
      }
      const { card, cut } = note!
      expect(BoardNewItemSchema.safeParse(card).success).toBe(true)
      expect(card.kind).toBe('sticky')
      expect(cut).toBe(clean.length > BOARD_TEXT_MAX)
      expect(card.text.length).toBeGreaterThanOrEqual(Math.min(clean.length, BOARD_TEXT_MAX - 1))
      expect(clean.toWellFormed().startsWith(card.text)).toBe(true)
    }),
    { numRuns: 500 },
  )
  expect(noteOf(`${'x'.repeat(1_999)}🎨`)).toMatchObject({
    card: { text: 'x'.repeat(1_999) },
    cut: true,
  })
  expect(TEXT_CUT).toContain('2,000')
})

test('a group stays together, on the board, and never exactly on a card that lies there', () => {
  const box = fc.record({
    x: place,
    y: place,
    w: fc.integer({ min: 20, max: 4_000 }),
    h: fc.integer({ min: 20, max: 4_000 }),
  })
  const middle = fc.integer({ min: -500, max: 25_000 })
  fc.assert(
    fc.property(fc.array(box, { minLength: 1, maxLength: 9 }), middle, middle, (boxes, x, y) => {
      const put = placedAround(boxes, { x, y }, [])
      const by = { x: put[0]!.x - boxes[0]!.x, y: put[0]!.y - boxes[0]!.y }
      put.forEach((one, at) => {
        expect(one).toEqual({ ...boxes[at], x: boxes[at]!.x + by.x, y: boxes[at]!.y + by.y })
        for (const side of [one.x, one.y]) {
          expect(side).toBeGreaterThanOrEqual(0)
          expect(side).toBeLessThanOrEqual(PLACE_MAX)
        }
      })
      // The same again: a little beside the first, unless that is the far corner.
      const [again] = placedAround(boxes, { x, y }, put)
      const corner =
        Math.max(...put.map((one) => one.x)) === PLACE_MAX &&
        Math.max(...put.map((one) => one.y)) === PLACE_MAX
      if (!corner) expect([again!.x, again!.y]).not.toEqual([put[0]!.x, put[0]!.y])
    }),
    { numRuns: 500 },
  )
  // Around its own middle nothing moves.
  const clip = { cards: [testCard({ x: 100, y: 100 }), testCard({ x: 401, y: 303 })], links: [] }
  expect(freshClip(clip, middleOf(clip), []).cards.map((card) => [card.x, card.y])).toEqual([
    ...[
      [100, 100],
      [401, 303],
    ],
  ])
})

test('images that reach past what is seen begin where it begins; others lie around the point', () => {
  const size = fc.record({
    w: fc.integer({ min: 20, max: 480 }),
    h: fc.integer({ min: 20, max: 900 }),
  })
  let past = 0
  fc.assert(
    fc.property(
      fc.array(size, { minLength: 1, maxLength: 6 }),
      fc.record({
        x: fc.nat(3_000),
        y: fc.nat(3_000),
        w: fc.integer({ min: 200, max: 2_000 }),
        h: fc.constant(900),
      }),
      fc.tuple(
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
      ),
      (sizes, sight, [right, down]) => {
        const at = { x: sight.x + right * sight.w, y: sight.y + down * sight.h }
        const row = sideBySide(sizes)
        const put = placedAround(row, seenFirst(row, at, sight), [])
        const wide = Math.max(...row.map((box) => box.x + box.w))
        const left = Math.min(...put.map((box) => box.x))
        if (wide + 40 > sight.w) {
          past += 1
          expect(Math.abs(left - (sight.x + 20))).toBeLessThanOrEqual(1)
        } else expect(Math.abs(left - Math.max(0, at.x - wide / 2))).toBeLessThanOrEqual(1)
      },
    ),
    { numRuns: 300 },
  )
  expect(past).toBeGreaterThan(50)
  // Before anything is measured there is nothing to go by.
  const none = { x: 0, y: 0, w: 0, h: 0 }
  expect(seenFirst([{ x: 0, y: 0, w: 480, h: 300 }], { x: 7, y: 9 }, none)).toEqual({ x: 7, y: 9 })
})

test('several images lie side by side and none on another', () => {
  const size = fc.record({
    w: fc.integer({ min: 20, max: 480 }),
    h: fc.integer({ min: 20, max: 4_000 }),
  })
  fc.assert(
    fc.property(fc.array(size, { maxLength: 50 }), (sizes) => {
      const boxes = sideBySide(sizes)
      boxes.forEach((a, at) => {
        expect(a).toMatchObject(sizes[at]!)
        for (const b of boxes.slice(at + 1))
          expect(a.x + a.w + 20 <= b.x || b.x + b.w + 20 <= a.x || a.y + a.h + 20 <= b.y).toBe(true)
      })
      if (sizes.length <= 4) expect(new Set(boxes.map(({ y }) => y)).size).toBeLessThanOrEqual(1)
    }),
  )
})

test('cards are chosen together with Shift and a click, or with the space bar while Tab goes on', () => {
  const [a, b, c] = [testCard(), testCard(), testCard()]
  const view = { byId: new Map([a, b].map((card) => [card.id, card as never])), links: [] }
  const ids = (choice: Parameters<typeof standing>[0]) => new Set(standing(choice, view).ids)
  const two = toggled(only(a.id), new Set([a.id]), b.id)
  expect(ids(two)).toEqual(new Set([a.id, b.id]))
  expect(standing(two, view)).toMatchObject({ card: null, last: b.id })
  expect(standing(toggled(two, ids(two), b.id), view)).toMatchObject({ card: a.id })
  // Tab leaves a group behind; after the space bar it takes the card with it.
  expect(ids(reachedBy(two, a.id))).toEqual(new Set([a.id]))
  const keeps = kept(only(a.id))
  expect(ids(reachedBy(keeps, b.id))).toEqual(new Set([a.id, b.id]))
  expect(ids(reachedBy(kept(reachedBy(keeps, b.id)), a.id))).toEqual(new Set([b.id, a.id]))
  expect(kept(keeps)).toMatchObject({ keeps: false })
  // A card that somebody deleted isn't chosen any more.
  expect(ids(allOf([a.id, c.id]))).toEqual(new Set([a.id]))
  expect(standing(only(c.id), view)).toMatchObject({ card: null, link: null, last: null })
})

test('the texts of the cards are what other programs get, in the order a person reads them', () => {
  const clip = {
    cards: [testCard({ y: 300, text: 'Second' }), testCard({ y: 0, text: 'First' })],
    links: [],
  }
  expect(clipText(clip)).toBe('First\n\nSecond')
})
