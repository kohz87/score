import {
  BoardListSchema,
  BoardSchema,
  BoardChangesSchema,
  type Board,
  type BoardSummary,
} from '@score/contract'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, test, vi } from 'vitest'
import { EMPTY_BOARD, PLAN_BOARD } from '../../src/hermes/fake/boards-seed.ts'
import {
  addAgent,
  newChat,
  rowsOf,
  say,
  settled,
  shown,
  start,
  stop,
  type Joined,
} from './join-helpers.ts'

// RT.U2-6: boards on a whole server in fake mode, as `start-server.ts` puts it together.

afterEach(() => vi.restoreAllMocks())

const listed = async ({ api }: Joined): Promise<BoardSummary[]> =>
  BoardListSchema.parse(await api('GET', '/api/boards')).boards
const read = async ({ api }: Joined, id: string): Promise<Board> =>
  BoardSchema.parse(await api('GET', `/api/boards/${id}`))
const named = async (joined: Joined, name: string) =>
  (await listed(joined)).find((board) => board.name === name)!

test('the sample is there once: the prototype’s plan by the sample team, and an empty board', async () => {
  const joined = await start()
  const plan = await read(joined, (await named(joined, PLAN_BOARD)).id)
  expect(plan.items.map(({ text }) => text).sort()).toEqual([
    'Announce in #general',
    'Draft notes',
    'Push release/2.4 (asks you)',
    'Review upgrade path',
    'This week',
  ])
  expect(plan.links).toHaveLength(3)
  // The frame is behind its cards.
  expect(plan.items.sort((a, b) => a.layer - b.layer)[0]).toMatchObject({ kind: 'frame' })
  for (const { by } of plan.items) {
    expect(by.kind).toBe('agent')
    expect(['lead', 'builder', 'reviewer', 'designer']).toContain(by.id)
  }
  const empty = await named(joined, EMPTY_BOARD)
  expect(empty.items).toBe(0)

  // One that the person deleted doesn't come back with the next start.
  expect((await joined.request('DELETE', `/api/boards/${empty.id}`)).statusCode).toBe(204)
  await stop(joined)
  const again = await start(joined.home)
  expect((await listed(again)).map(({ name }) => name)).toEqual([PLAN_BOARD])
}, 60_000)

test('asked to draw, the scripted agent draws three connected cards under its name; removed, it keeps it', async () => {
  const joined = await start()
  await addAgent(joined)
  const chat = await newChat(joined)
  const { id } = await named(joined, EMPTY_BOARD)
  const ask = `On the board '${EMPTY_BOARD}' (\`${id}\`): [fake:draw]`

  // Not allowed: it has no such tool.
  await joined.api('PUT', '/api/agents/helper/mcp', { enabled: true, writesEnabled: false })
  const refused = await say(joined, chat, ask)
  await settled(joined, refused)
  expect(shown(joined, refused)).toContain('I have no tool for boards here.')
  expect((await read(joined, id)).seq).toBe(0)

  await joined.api('PUT', '/api/agents/helper/mcp', { enabled: true, writesEnabled: true })
  const run = await say(joined, chat, ask)
  await settled(joined, run)
  expect(shown(joined, run)).toContain('I drew three cards.')
  const board = await read(joined, id)
  board.items.sort((a, b) => a.layer - b.layer)
  const by = { kind: 'agent', id: 'helper', name: 'The helper' }
  expect(board.items.map((item) => [item.text, item.by])).toEqual([
    ['Watch errors for a day', by],
    ['Write a short retro', by],
    ['Plan 2.5', by],
  ])
  const [first, second, third] = board.items.map((item) => item.id)
  // The lists of a board have no order of their own.
  expect(new Set(board.links.map(({ from, to }) => `${from} ${to}`))).toEqual(
    new Set([`${first} ${second}`, `${second} ${third}`]),
  )
  const { changes } = BoardChangesSchema.parse(
    await joined.api('GET', `/api/boards/${id}/changes?since=0`),
  )
  expect(changes.map((change) => change.runId)).toEqual(Array(5).fill(run))

  expect((await joined.request('DELETE', '/api/score-agents/helper')).statusCode).toBe(204)
  expect((await read(joined, id)).items.map((item) => item.by)).toEqual([by, by, by])
}, 60_000)

test('a board deleted 30 days ago goes for good with the hourly clean-up; the others stay', async () => {
  const timers = vi.spyOn(globalThis, 'setInterval')
  const joined = await start()
  const { id } = await named(joined, PLAN_BOARD)
  await joined.api('DELETE', `/api/boards/${id}`)
  joined.server.db.tx((sqlite) =>
    sqlite
      .prepare("UPDATE boards SET deleted_at = '2026-01-01T00:00:00.000Z' WHERE id = ?")
      .run(id),
  )
  for (const [work, every] of timers.mock.calls)
    if (every === 60 * 60 * 1000) (work as () => void)()
  expect(rowsOf(joined, 'SELECT name FROM boards')).toEqual([{ name: EMPTY_BOARD }])
  expect(rowsOf(joined, 'SELECT 1 FROM board_changes')).toEqual([])
}, 60_000)

// What an agent has read is kept by the boards object: with two of them, an agent that read over one way in would be told
// over the other that it never read the card.
test('one boards object serves the page, the tools of Score’s agents and the MCP clients', () => {
  const src = fileURLToPath(new URL('../../src/', import.meta.url))
  const made = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .flatMap((file) =>
      [...readFileSync(join(src, file), 'utf8').matchAll(/(?<!function )\bcreateBoards\(/g)].map(
        () => file,
      ),
    )
  expect(made).toEqual(['start-server.ts'])
})
