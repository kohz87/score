import { randomUUID } from 'node:crypto'
import { boardImageSize, type BoardNewItem } from '@score/contract'
import { expect, test } from 'vitest'
import { insertRow } from '../../db-helpers.ts'
import { act, BUILDER, card, desk, done, onServer, PICTURES, YOU } from './helpers.ts'

// RT.U2-8: an image is a card with a picture. What the property tests don't say in words.

const [WIDE] = PICTURES as [(typeof PICTURES)[number]]
const picture = (over: Partial<BoardNewItem> = {}): BoardNewItem =>
  card({ kind: 'image', text: 'Floor plan', image: WIDE, ...boardImageSize(WIDE, 480), ...over })

test('an image keeps its picture and its proportion, whatever width is asked for', async () => {
  const server = desk()
  const board = await server.board()
  const item = picture()
  await done(server, board, YOU, { type: 'add', item })
  const size = async (w: number, by = YOU) => {
    await done(server, board, by, { type: 'size', id: item.id, w })
    const { w: wide, h: high } = onServer(server, board).items[0]!
    return [wide, high]
  }
  expect(await size(800)).toEqual([800, 450])
  // An agent may do it too; what is too small or too large comes out at the limit, still in proportion.
  expect(await size(20, BUILDER)).toEqual([36, 20])
  expect(await size(4_000)).toEqual([4_000, 2_250])
  expect(onServer(server, board).items[0]).toMatchObject({ image: WIDE, text: 'Floor plan' })
})

test('only a person adds a picture, and only one that is in Score', async () => {
  const server = desk()
  const board = await server.board()
  insertRow(server.db.sqlite, 'media', {
    ...{ id: 'doc', sha256: 'd'.repeat(64), content_type: 'application/pdf', size: 9 },
    ...{ created_at: '', last_used_at: '', refs: 0 },
  })
  const note = card()
  await done(server, board, YOU, { type: 'add', item: note })
  const refused = async (by: typeof YOU, item: BoardNewItem) => {
    const before = onServer(server, board)
    const result = await act(server, board, by, { type: 'add', item })
    expect(onServer(server, board)).toEqual(before)
    return result.status === 'refused' && result.reason
  }
  const of = (mediaId: string) => picture({ image: { ...WIDE, mediaId } })
  expect(await refused(BUILDER, picture())).toBe('Only a person can add a picture.')
  expect(await refused(YOU, of('nowhere'))).toBe(
    'This picture isn’t in Score any more. Add it from its file again.',
  )
  expect(await refused(YOU, of('doc'))).toBe(
    'This file isn’t a picture. A board takes PNG, JPEG, GIF and WebP.',
  )
  expect(await act(server, board, YOU, { type: 'size', id: note.id, w: 300 })).toEqual({
    ...{ status: 'refused', reason: 'Only an image can be made larger or smaller.' },
  })
})

test('one act of many changes is taken back at once: what others changed since stays, with its reason (U2-8e)', async () => {
  const server = desk()
  const board = await server.board()
  const [a, b, c] = [picture(), card(), card()]
  const theirs = await done(server, board, BUILDER, { type: 'add', item: c })
  const seqs: number[] = []
  for (const item of [a, b]) seqs.push(await done(server, board, YOU, { type: 'add', item }))
  const line = { type: 'connect' as const, id: randomUUID(), from: a.id, to: b.id }
  seqs.push(await done(server, board, YOU, line))
  await done(server, board, BUILDER, { type: 'move', id: b.id, x: 1, y: 1 })
  const changeId = randomUUID()
  const ask = () => server.boards.undo(board, changeId, [...seqs, theirs, seqs[0]!, 999], YOU)
  const answer = await ask()
  expect(answer.undone).toEqual([seqs[2], seqs[0]])
  expect(answer.stayed).toEqual([
    { seq: 999, reason: 'There is no such change on this board.' },
    { seq: theirs, reason: 'Only the one who made a change can take it back.' },
    { seq: seqs[1], reason: 'builder has changed this card since.' },
  ])
  expect(onServer(server, board).links).toEqual([])
  expect(new Set(onServer(server, board).items.map(({ id }) => id))).toEqual(new Set([b.id, c.id]))
  // Asked for twice, it is done once.
  expect(await ask()).toEqual(answer)
})

test('a deleted image comes back with its picture and the size it had', async () => {
  const server = desk()
  const board = await server.board()
  const item = picture()
  await done(server, board, YOU, { type: 'add', item })
  await done(server, board, YOU, { type: 'size', id: item.id, w: 800 })
  const before = onServer(server, board).items[0]!
  const seq = await done(server, board, BUILDER, { type: 'delete', id: item.id })
  await server.boards.undo(board, randomUUID(), seq, BUILDER)
  const [back] = onServer(server, board).items
  expect(back).toEqual({ ...before, textRev: back!.textRev })
})
