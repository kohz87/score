import { randomUUID } from 'node:crypto'
import { boardImageSize, compareBoardLayers } from '@score/contract'
import { expect, test } from 'vitest'
import { BUILDER, card, desk, done, onServer, PICTURES, YOU } from './helpers.ts'

// RT.U2-10: a new size for every kind of card. The random ones are in converge.property.test.ts and undo.property.test.ts.

test('a sticky, a box and a frame get the size that was asked for; what isn’t named stays', async () => {
  const server = desk()
  const board = await server.board()
  for (const kind of ['sticky', 'box', 'frame'] as const) {
    const item = card({ kind })
    const { id } = item
    const now = () => {
      const { x, y, w, h } = onServer(server, board).items.find((one) => one.id === id)!
      return [x, y, w, h]
    }
    await done(server, board, YOU, { type: 'add', item })
    await done(server, board, YOU, { type: 'size', id, w: 300 })
    expect(now(), kind).toEqual([60, 90, 300, 80])
    const seq = await done(server, board, YOU, { type: 'size', id, w: 260, h: 200, x: 100, y: 0 })
    expect(now(), kind).toEqual([100, 0, 260, 200])
    await server.boards.undo(board, randomUUID(), seq, YOU)
    expect(now(), kind).toEqual([60, 90, 300, 80])
  }
})

test('a new size stays once somebody has moved the card, and a move once somebody has pulled it', async () => {
  const server = desk()
  const board = await server.board()
  const undo = (seq: number, by = YOU) => server.boards.undo(board, randomUUID(), seq, by)
  const note = card()
  await done(server, board, YOU, { type: 'add', item: note })
  const sized = await done(server, board, YOU, { type: 'size', id: note.id, w: 300 })
  const moved = await done(server, board, BUILDER, { type: 'move', id: note.id, x: 5, y: 5 })
  expect(await undo(sized)).toMatchObject({
    ...{ undone: [], stayed: [{ seq: sized, reason: 'builder has changed this card since.' }] },
  })
  await done(server, board, YOU, { type: 'size', id: note.id, w: 200 })
  expect((await undo(moved, BUILDER)).undone).toEqual([])

  // The size of an image is a thing of its own, unless the pull moved it too.
  const [image] = PICTURES
  const plan = card({ kind: 'image', image, ...boardImageSize(image!, 480) })
  await done(server, board, YOU, { type: 'add', item: plan })
  const { id } = plan
  const right = await done(server, board, YOU, { type: 'size', id, w: 640 })
  const left = await done(server, board, YOU, { type: 'size', id, w: 800, x: 0 })
  await done(server, board, BUILDER, { type: 'move', id, x: 7, y: 7 })
  expect((await undo(left)).undone).toEqual([])
  const again = await done(server, board, YOU, { type: 'size', id, w: 320 })
  await done(server, board, BUILDER, { type: 'move', id, x: 9, y: 9 })
  expect((await undo(again)).undone).toEqual([again])
  expect(onServer(server, board).items.find((one) => one.id === id)).toMatchObject({
    ...{ x: 9, y: 9, w: 800, h: 450 },
  })
  expect((await undo(right)).undone).toEqual([])
})

test('a frame that is pulled changes alone: neither what is inside nor which card lies on which', async () => {
  const server = desk()
  const board = await server.board()
  const outer = card({ kind: 'frame', x: 0, y: 0, w: 600, h: 600 })
  const inner = card({ kind: 'frame', x: 50, y: 50, w: 200, h: 200 })
  const note = card({ x: 60, y: 60, w: 100 })
  for (const item of [outer, inner, note]) await done(server, board, YOU, { type: 'add', item })
  const all = () => onServer(server, board).items
  const order = () => [...all()].sort(compareBoardLayers).map(({ id }) => id)
  const before = { order: order(), others: all().filter(({ id }) => id !== inner.id) }
  expect(before.order).toEqual([outer.id, inner.id, note.id])
  // Out of the outer frame and away from the note.
  const size = { w: 900, h: 60, x: 300, y: 400 }
  await done(server, board, YOU, { type: 'size', id: inner.id, ...size })
  expect(order()).toEqual(before.order)
  expect(all().filter(({ id }) => id !== inner.id)).toEqual(before.others)
})
