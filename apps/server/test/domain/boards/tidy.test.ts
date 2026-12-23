import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { KEPT_AFTER_DELETE_MS, tidyBoards } from '../../../src/domain/boards/tidy.ts'
import { card, desk, done, onServer, START, YOU } from './helpers.ts'

const TABLES = ['boards', 'board_items', 'board_links', 'board_changes']

test('a board goes for good 30 days after it was deleted; one that is there keeps its whole history', async () => {
  const server = desk()
  const { boards, db } = server
  const filled = async (name: string) => {
    const { id } = await boards.make(name)
    const [a, b] = [card(), card()]
    for (const item of [a, b]) await done(server, id, YOU, { type: 'add', item })
    await done(server, id, YOU, { type: 'connect', id: randomUUID(), from: a.id, to: b.id })
    await done(server, id, YOU, { type: 'delete', id: a.id })
    return id
  }
  const [kept, gone] = [await filled('Kept'), await filled('Gone')]
  const before = { board: onServer(server, kept), changes: boards.since(kept, 0) }
  await boards.remove(gone)
  for (const ask of [
    () => boards.read(gone),
    () => boards.since(gone, 0),
    () => boards.remove(gone),
    () => boards.rename(gone, 'Again'),
    () => boards.change(gone, [], YOU, null),
    () => boards.undo(gone, randomUUID(), 1, YOU),
  ])
    await expect((async () => ask())()).rejects.toMatchObject({ status: 404 })

  const rows = () =>
    TABLES.map((table) => {
      const column = table === 'boards' ? 'id' : 'board_id'
      return db.sqlite.prepare(`SELECT 1 FROM ${table} WHERE ${column} = ?`).all(gone).length
    })
  const stored = rows()
  expect(stored).toEqual([1, 2, 1, 4])
  expect(tidyBoards(db, { now: START + KEPT_AFTER_DELETE_MS - 1 })).toBe(0)
  expect(rows()).toEqual(stored)
  expect(tidyBoards(db, { now: START + KEPT_AFTER_DELETE_MS })).toBe(1)
  expect(rows()).toEqual([0, 0, 0, 0])
  expect(tidyBoards(db, { now: START + 100 * KEPT_AFTER_DELETE_MS })).toBe(0)
  expect({ board: onServer(server, kept), changes: boards.since(kept, 0) }).toEqual(before)
})

test('authors have the names of the team, and an agent that was removed keeps its name', async () => {
  const server = desk()
  const board = await server.board()
  const item = card()
  for (const id of ['builder', 'nobody'])
    await done(
      server,
      board,
      { kind: 'agent', id },
      { type: 'add', item: { ...item, id: randomUUID() } },
    )
  const names = () => server.boards.since(board, 0).changes.map(({ by }) => by.name)
  expect(names()).toEqual(['builder', 'nobody'])
  server.db.sqlite.exec(
    "UPDATE agent_profiles SET name = 'The builder', removed_at = '2026-12-23T09:00:00.000Z' WHERE id = 'builder'",
  )
  expect(names()).toEqual(['The builder', 'nobody'])
})
