import { randomUUID } from 'node:crypto'
import type { BoardChangeRequest } from '@score/contract'
import { expect, test } from 'vitest'
import { applyChange, emptyBoard } from '../../../src/domain/boards/apply.ts'
import { asked, act, BUILDER, card, desk, DESIGNER, done, onServer, YOU } from './helpers.ts'

// The table of docs/briefs/RT.U2-2-changes.md, line by line, and the limits.

const NAMED = { you: { ...YOU, name: 'You' }, builder: { ...BUILDER, name: 'builder' } }

test('two do something at once: each line of the table', async () => {
  const server = desk()
  const board = await server.board()
  const [a, b] = [card(), card()]
  await done(server, board, YOU, { type: 'add', item: a })
  await done(server, board, YOU, { type: 'add', item: b })
  const item = (id: string) => onServer(server, board).items.find((one) => one.id === id)

  // Move and text of one card: both stay.
  await done(server, board, YOU, { type: 'move', id: a.id, x: 5, y: 6 })
  const text = { type: 'text' as const, id: a.id, baseRev: 1 }
  const textRev = await done(server, board, BUILDER, { ...text, text: 'Builder’s' })
  expect(item(a.id)).toMatchObject({ x: 5, y: 6, text: 'Builder’s', textRev, by: NAMED.you })

  // Text and text: the second is told what is there and whose it is.
  expect(await act(server, board, YOU, { ...text, text: 'Mine' })).toEqual({
    ...{ status: 'conflict', current: 'Builder’s', currentRev: textRev, by: NAMED.builder },
  })
  expect(item(a.id)!.text).toBe('Builder’s')

  // Move and move: the later number wins, and both are in the history.
  await done(server, board, BUILDER, { type: 'move', id: a.id, x: 7, y: 8 })
  expect(item(a.id)).toMatchObject({ x: 7, y: 8 })
  const moves = server.boards.since(board, 0).changes.filter(({ change }) => change.type === 'move')
  expect(moves.map(({ by }) => by)).toEqual([NAMED.you, NAMED.builder])

  // The same connection twice; the other way round is another one.
  const line = { type: 'connect' as const, from: a.id, to: b.id }
  const [first, second, other] = [randomUUID(), randomUUID(), randomUUID()]
  const seq = await done(server, board, YOU, { ...line, id: first })
  expect(await act(server, board, BUILDER, { ...line, id: second })).toEqual({
    ...{ status: 'applied', seq },
  })
  await done(server, board, BUILDER, { type: 'connect', id: other, from: b.id, to: a.id })
  const { links } = onServer(server, board)
  expect(links.map(({ id }) => id).sort()).toEqual([first, other].sort())

  // Delete takes the connections with it, and whatever comes later is told so.
  await done(server, board, DESIGNER, { type: 'delete', id: a.id })
  expect(onServer(server, board)).toMatchObject({ items: [{ id: b.id }], links: [] })
  for (const change of [
    { ...text, text: 'late' },
    { type: 'move' as const, id: a.id, x: 0, y: 0 },
    { type: 'layer' as const, id: a.id, to: 'front' as const },
    { type: 'delete' as const, id: a.id },
    { type: 'add' as const, item: a },
    { ...line, id: randomUUID() },
    { type: 'disconnect' as const, id: first },
    { type: 'move' as const, id: randomUUID(), x: 0, y: 0 },
  ])
    expect(await act(server, board, YOU, change), change.type).toEqual({ status: 'gone' })
})

test('an id that is on the board already is refused, for a card and for a connection', async () => {
  const server = desk()
  const board = await server.board()
  const [a, b] = [card(), card()]
  for (const item of [a, b]) await done(server, board, YOU, { type: 'add', item })
  const id = randomUUID()
  await done(server, board, YOU, { type: 'connect', id, from: a.id, to: b.id })
  expect(await act(server, board, BUILDER, { type: 'add', item: a })).toEqual({
    ...{ status: 'refused', reason: 'This card is on the board already.' },
  })
  expect(
    await act(server, board, BUILDER, { type: 'connect', id, from: b.id, to: a.id }),
  ).toMatchObject({ status: 'refused' })
})

test('what an undo puts back keeps its owner and its layer; without one, a deleted id stays gone', () => {
  const [a, b] = [card(), card()]
  const line = { type: 'connect' as const, id: randomUUID(), from: a.id, to: b.id }
  const board = [
    { type: 'add' as const, item: a },
    { type: 'add' as const, item: b },
    line,
    { type: 'disconnect' as const, id: line.id },
    { type: 'delete' as const, id: a.id },
  ].reduce((now, change) => applyChange(now, change, BUILDER).board, emptyBoard())
  const add = { type: 'add' as const, item: a }
  expect(applyChange(board, add, YOU)).toEqual({ board, result: { status: 'gone' }, before: null })
  const back = applyChange(board, add, YOU, { by: BUILDER, layer: 1 }).board
  expect(back.cards.get(a.id)).toMatchObject({ by: BUILDER, layer: 1, textBy: YOU })
  expect(applyChange(back, line, YOU).result).toEqual({ status: 'gone' })
  const again = applyChange(back, line, YOU, { by: BUILDER }).board
  expect(again.lines.get(line.id)).toMatchObject({ by: BUILDER, seq: 7, deletedSeq: null })
  expect(again.count).toEqual({ cards: 2, lines: 1 })
})

test('one that fails stops none of the others, and the same id gets its first answer whatever has happened since', async () => {
  const server = desk()
  const { boards } = server
  const board = await server.board()
  const [a, b] = [card(), card()]
  const add = asked({ type: 'add', item: a })
  const batch: BoardChangeRequest[] = [
    add,
    asked({ type: 'move', id: b.id, x: 1, y: 1 }),
    asked({ type: 'text', id: a.id, text: 'Second', baseRev: 9 }),
    add,
    asked({ type: 'add', item: a }),
    asked({ type: 'delete', id: a.id }),
  ]
  const { seq, results } = await boards.change(board, batch, YOU, null)
  expect(seq).toBe(2)
  expect(results.map(({ status }) => status)).toEqual([
    ...['applied', 'gone', 'conflict', 'applied', 'refused', 'applied'],
  ])
  // The deleted card is back, so every one of them could come out differently now.
  await boards.undo(board, randomUUID(), 2, YOU)
  await done(server, board, YOU, { type: 'add', item: b })
  const before = onServer(server, board)
  expect((await boards.change(board, batch, YOU, null)).results).toEqual(results)
  expect(onServer(server, board)).toEqual(before)
})

test('2,000 cards, 5,000 connections and 100 boards fit, and one more is refused with a sentence', async () => {
  const server = desk()
  const { boards } = server
  const board = await server.board()
  const cards = Array.from({ length: 2_000 }, () => card())
  const all = async (changes: BoardChangeRequest[]) => {
    for (let at = 0; at < changes.length; at += 50) {
      const { results } = await boards.change(board, changes.slice(at, at + 50), YOU, null)
      expect(results.every(({ status }) => status === 'applied')).toBe(true)
    }
  }
  await all(cards.map((item) => asked({ type: 'add', item })))
  const line = (from: number, to: number) =>
    asked({ type: 'connect', id: randomUUID(), from: cards[from]!.id, to: cards[to]!.id })
  // All of them at two cards, which is the most that one delete can take along.
  await all(Array.from({ length: 1_999 }, (_, at) => line(0, at + 1)))
  await all(Array.from({ length: 1_999 }, (_, at) => line(at + 1, 0)))
  await all(Array.from({ length: 1_002 }, (_, at) => line(1, at + 2)))
  const full = { status: 'refused', reason: expect.stringContaining('This board is full') }
  expect(await act(server, board, BUILDER, { type: 'add', item: card() })).toMatchObject(full)
  expect(await act(server, board, BUILDER, line(1, 1_900).change)).toMatchObject(full)

  const before = onServer(server, board)
  const seq = await done(server, board, YOU, { type: 'delete', id: cards[0]!.id })
  expect(boards.read(board).links).toHaveLength(1_002)
  await boards.undo(board, randomUUID(), seq, YOU)
  const after = onServer(server, board)
  expect(after.links).toEqual(before.links)
  expect(after.items).toHaveLength(2_000)
  expect(boards.since(board, seq)).toMatchObject({ reset: true, changes: [] })

  for (let at = boards.list().length; at < 100; at += 1) await boards.make(`Board ${at}`)
  await expect(boards.make('One more')).rejects.toMatchObject({ status: 409, code: 'conflict' })
  await boards.remove(board)
  await boards.make('One more')
}, 120_000)

test('a browser that is up to 500 behind is told what it missed; one that is further, or ahead, loads anew', async () => {
  const server = desk()
  const { boards } = server
  const board = await server.board()
  const item = card()
  await done(server, board, YOU, { type: 'add', item })
  for (let at = 0; at < 10; at += 1)
    await boards.change(
      board,
      Array.from({ length: 50 }, (_, x) => asked({ type: 'move', id: item.id, x, y: at })),
      ...([BUILDER, 'run-1'] as const),
    )
  expect(boards.since(board, 0)).toEqual({ seq: 501, reset: true, changes: [] })
  const page = boards.since(board, 1)
  expect(page).toMatchObject({ seq: 501, reset: false })
  expect(page.changes.map(({ seq }) => seq)).toEqual(Array.from({ length: 500 }, (_, at) => at + 2))
  expect(page.changes[0]).toMatchObject({ by: NAMED.builder, runId: 'run-1', layer: null })
  expect(boards.since(board, 501)).toEqual({ seq: 501, reset: false, changes: [] })
  expect(boards.since(board, 502)).toEqual({ seq: 501, reset: true, changes: [] })
})
