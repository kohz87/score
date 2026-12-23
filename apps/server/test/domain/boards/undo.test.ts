import { randomUUID } from 'node:crypto'
import { compareBoardLayers } from '@score/contract'
import { expect, test } from 'vitest'
import {
  BUILDER,
  card,
  desk,
  DESIGNER,
  done,
  onServer,
  rebuilt,
  YOU,
  type Desk,
} from './helpers.ts'

const undo = ({ boards }: Desk, board: string, seq: number, by = YOU) =>
  boards.undo(board, randomUUID(), seq, by)
const connect = (from: string, to: string) => ({
  ...{ type: 'connect' as const, id: randomUUID(), from, to },
})

test('each reason to stay is a sentence, and nothing changes', async () => {
  const server = desk()
  const board = await server.board()
  const [a, b, c] = [card(), card(), card()]
  const added = await done(server, board, YOU, { type: 'add', item: a })
  await done(server, board, YOU, { type: 'add', item: b })
  const moved = await done(server, board, YOU, { type: 'move', id: a.id, x: 1, y: 1 })
  await done(server, board, BUILDER, { type: 'move', id: a.id, x: 2, y: 2 })
  const theirs = await done(server, board, BUILDER, { type: 'add', item: c })
  const line = connect(a.id, c.id)
  const joined = await done(server, board, YOU, line)
  const parted = await done(server, board, YOU, { type: 'disconnect', id: line.id })
  const again = await done(server, board, YOU, connect(a.id, c.id))
  const stays = async (seq: number, reason: string) => {
    const before = onServer(server, board)
    expect(await undo(server, board, seq)).toEqual({
      ...{ seq: before.seq, undone: [], stayed: [{ seq, reason }] },
    })
    expect(onServer(server, board)).toEqual(before)
  }
  await stays(99, 'There is no such change on this board.')
  await stays(theirs, 'Only the one who made a change can take it back.')
  await stays(added, 'builder has changed this card since.')
  await stays(moved, 'builder has changed this card since.')
  await stays(joined, 'This connection was removed since.')
  await stays(parted, 'These two cards were connected again since.')

  const { seq } = await undo(server, board, again)
  await stays(again, 'This was taken back already.')
  await stays(seq, 'An undo can’t be taken back.')
  const mine = await done(server, board, YOU, { type: 'move', id: b.id, x: 1, y: 1 })
  await done(server, board, YOU, { type: 'move', id: b.id, x: 2, y: 2 })
  await stays(mine, 'You have changed this card since.')
  await done(server, board, DESIGNER, { type: 'delete', id: c.id })
  await stays(parted, 'A card at one end of this connection was deleted since.')
  await done(server, board, DESIGNER, { type: 'delete', id: b.id })
  await stays(mine, 'This card was deleted since.')
})

test('a card that somebody else connected stays, until that is taken back', async () => {
  const server = desk()
  const board = await server.board()
  const [a, b] = [card(), card()]
  const added = await done(server, board, YOU, { type: 'add', item: a })
  await done(server, board, BUILDER, { type: 'add', item: b })
  const joined = await done(server, board, BUILDER, connect(b.id, a.id))
  expect(await undo(server, board, added)).toMatchObject({ undone: [] })
  await undo(server, board, joined, BUILDER)
  expect(await undo(server, board, added)).toMatchObject({ undone: [added], stayed: [] })
  expect(onServer(server, board).items.map(({ id }) => id)).toEqual([b.id])
})

test('a deleted card comes back where it lay, as its owner’s, with the connections whose other end is there', async () => {
  const server = desk()
  const board = await server.board()
  const [a, b, c, d] = [card({ text: 'Launch' }), card(), card(), card()]
  for (const item of [a, b, c, d]) await done(server, board, BUILDER, { type: 'add', item })
  await done(server, board, BUILDER, { type: 'layer', id: a.id, to: 'back' })
  await done(server, board, DESIGNER, connect(a.id, b.id))
  await done(server, board, BUILDER, connect(c.id, a.id))
  await done(server, board, BUILDER, connect(a.id, d.id))
  const before = onServer(server, board)
  const seq = await done(server, board, YOU, { type: 'delete', id: a.id })
  await done(server, board, BUILDER, { type: 'delete', id: d.id })
  server.told.length = 0

  const changeId = randomUUID()
  await server.boards.undo(board, changeId, seq, YOU)
  const now = onServer(server, board)
  const back = now.items.find(({ id }) => id === a.id)!
  expect(back).toEqual({ ...before.items.find(({ id }) => id === a.id), textRev: seq + 2 })
  expect(back.layer).toBe(-5)
  expect(now.links).toEqual(before.links.filter(({ to }) => to !== d.id))
  await server.ingest.flushListeners()
  expect(server.told.map((change) => change.changeId)).toEqual([
    changeId,
    `${changeId}.2`,
    `${changeId}.3`,
  ])
  for (const told of server.told)
    expect(told).toMatchObject({ undoes: seq, by: { id: 'you' }, runId: null })
  expect(server.told[0]).toMatchObject({ owner: { id: 'builder' }, layer: -5 })
})

test('an undo that is asked for twice gets its first answer, also when its receipt is gone', async () => {
  const server = desk()
  const board = await server.board()
  const item = card()
  await done(server, board, YOU, { type: 'add', item })
  for (const change of [
    { type: 'move', id: item.id, x: 1, y: 1 },
    { type: 'layer', id: item.id, to: 'back' },
    { type: 'delete', id: item.id },
  ] as const)
    await done(server, board, BUILDER, change, 'run-1')
  const changeId = randomUUID()
  const ask = () => server.boards.undoRun(board, changeId, 'run-1')
  const first = await ask()
  expect(first).toEqual({ seq: 7, undone: [4, 3, 2], stayed: [] })
  await done(server, board, BUILDER, { type: 'move', id: item.id, x: 3, y: 3 }, 'run-1')
  expect(await ask()).toEqual({ ...first, seq: 8 })
  server.db.sqlite.exec('DELETE FROM request_receipts')
  expect(await ask()).toEqual({ ...first, seq: 8 })
  // An id that belongs to an ordinary change says so and does nothing.
  const { changeId: used } = server.boards.since(board, 0).changes[0]!
  await expect(server.boards.undo(board, used, 1, YOU)).rejects.toMatchObject({ status: 409 })
  expect(await server.boards.undoRun(board, randomUUID(), 'unknown')).toEqual({
    ...{ seq: 8, undone: [], stayed: [] },
  })
})

test('a run whose card the person has moved keeps that card, and the answer says why', async () => {
  const server = desk()
  const board = await server.board()
  const [a, b] = [card(), card()]
  const first = await done(server, board, BUILDER, { type: 'add', item: a }, 'run-1')
  const second = await done(server, board, BUILDER, { type: 'add', item: b }, 'run-1')
  await done(server, board, YOU, { type: 'move', id: a.id, x: 1, y: 1 })
  expect(await server.boards.undoRun(board, randomUUID(), 'run-1')).toEqual({
    ...{ seq: 4, undone: [second] },
    stayed: [{ seq: first, reason: 'You have changed this card since.' }],
  })
})

test('a frame that was opened in another one comes back just above it, after a delete and after “front”', async () => {
  const server = desk()
  const board = await server.board()
  const frame = (x: number, side: number) => card({ kind: 'frame', x, y: x, w: side, h: side })
  const [note, big, small] = [card(), frame(0, 900), frame(20, 300)]
  for (const item of [note, big, small]) await done(server, board, YOU, { type: 'add', item })
  const order = () => [...onServer(server, board).items].sort(compareBoardLayers)
  const start = order().map((item) => ({ ...item, textRev: 0 }))
  expect(start.map(({ id }) => id)).toEqual([big.id, small.id, note.id])
  expect(start[1]).toMatchObject({ layer: -3, within: [-2] })
  for (const change of [
    { type: 'layer', id: small.id, to: 'front' },
    { type: 'delete', id: small.id },
  ] as const) {
    const seq = await done(server, board, YOU, change)
    expect(order().map(({ id }) => id)).not.toEqual(start.map(({ id }) => id))
    expect(await undo(server, board, seq)).toMatchObject({ undone: [seq] })
    expect(order().map((item) => ({ ...item, textRev: 0 }))).toEqual(start)
    expect(rebuilt(server, board).board).toEqual(onServer(server, board))
  }
})
