import { expect, test } from 'vitest'
import { resetDatabaseHistory } from '../../../src/history-reset.ts'
import { act, BUILDER, card, desk, done, onServer, YOU } from './helpers.ts'

// U2-6a: `reset-history` retires unfinished work of agents. What they and the person drew is no work that can be sent again.

const TABLES = ['boards', 'board_items', 'board_links', 'board_changes']

test('reset-history leaves every row of the four tables of boards as it is', async () => {
  const server = desk()
  const rows = () =>
    TABLES.map((name) => server.db.read((sqlite) => sqlite.prepare(`SELECT * FROM ${name}`).all()))
  // A board that was deleted a moment ago, and one with each kind of change on it, some of a run that is still going.
  await done(server, await server.board(), YOU, { type: 'add', item: card() })
  const board = await server.board()
  const [first, second, third] = [card(), card({ kind: 'box' }), card({ kind: 'frame' })]
  for (const item of [first, second, third])
    await done(server, board, BUILDER, { type: 'add', item }, 'run-open')
  const link = card().id
  await done(server, board, YOU, { type: 'connect', id: link, from: first.id, to: second.id })
  await done(server, board, YOU, { type: 'move', id: first.id, x: 500, y: 500 })
  await done(server, board, YOU, { type: 'text', id: first.id, text: 'Mine', baseRev: 1 })
  await done(server, board, BUILDER, { type: 'layer', id: first.id, to: 'back' }, 'run-open')
  await done(server, board, YOU, { type: 'disconnect', id: link })
  await done(server, board, YOU, { type: 'delete', id: third.id })

  const before = rows()
  expect(before.map((list) => list.length)).toEqual([2, 4, 1, 10])
  const shown = onServer(server, board)
  resetDatabaseHistory(server.db.sqlite, '2026-12-23T09:00:00.000Z')
  expect(rows()).toEqual(before)
  expect(onServer(server, board)).toEqual(shown)
  // And it can be drawn on as before.
  expect(await act(server, board, YOU, { type: 'delete', id: first.id })).toMatchObject({
    status: 'applied',
    seq: 10,
  })
})
