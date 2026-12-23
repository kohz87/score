import { randomUUID } from 'node:crypto'
import type { BoardChange, BoardNewItem } from '@score/contract'
import type { ScoreDb } from '../../db/index.ts'
import { changeBoard, makeBoard } from '../../domain/boards/store.ts'
import { minutes } from './team-seed-helpers.ts'

// The boards of fake mode (RT.U2-6): the prototype's "Release 2.4 plan" as the sample team drew it, and an empty one.

export const PLAN_BOARD = 'Release 2.4 plan'
export const EMPTY_BOARD = 'Score runtime map'
/** It stays when the person deletes the boards, so they don't come back. */
const MARK = 'fake_boards'

const SIZE = { w: 180, h: 80 }
const CARDS: [by: string, card: Omit<BoardNewItem, 'id'>][] = [
  [
    'designer',
    { kind: 'frame', x: 40, y: 40, w: 220, h: 300, colour: '#2a2f39', text: 'This week' },
  ],
  ['builder', { kind: 'sticky', x: 60, y: 90, ...SIZE, colour: '#ffd666', text: 'Draft notes' }],
  [
    'reviewer',
    { kind: 'sticky', x: 60, y: 200, ...SIZE, colour: '#ffd666', text: 'Review upgrade path' },
  ],
  [
    'lead',
    { kind: 'box', x: 340, y: 90, ...SIZE, colour: '#7c6cf2', text: 'Push release/2.4 (asks you)' },
  ],
  [
    'designer',
    { kind: 'sticky', x: 340, y: 230, ...SIZE, colour: '#9de3c6', text: 'Announce in #general' },
  ],
]

/** Once per data folder. Written before anybody is connected, so nobody is told. */
export function seedFakeBoards(db: ScoreDb, nowMs = Date.now()): void {
  db.tx((sqlite) => {
    if (sqlite.prepare('SELECT 1 FROM meta WHERE key = ?').get(MARK)) return
    sqlite.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(MARK, minutes(nowMs, 0))
    const { id: boardId } = makeBoard(sqlite, PLAN_BOARD, minutes(nowMs, 60))
    makeBoard(sqlite, EMPTY_BOARD, minutes(nowMs, 30))
    const draw = (by: string, change: BoardChange, at: string) => {
      const request = { changeId: randomUUID(), change }
      const who = { kind: 'agent' as const, id: by }
      const { results } = changeBoard(sqlite, boardId, [request], who, null, at)
      if (results[0]?.status !== 'applied') throw new Error('The sample board could not be drawn')
    }
    const cards = CARDS.map(([by, card]) => ({ by, item: { id: randomUUID(), ...card } }))
    cards.forEach(({ by, item }, at) => draw(by, { type: 'add', item }, minutes(nowMs, 58 - at)))
    // The cards in the order of the work; the frame isn't one of them.
    const steps = cards.slice(1).map(({ item }) => item.id)
    steps.slice(1).forEach((to, at) => {
      const link = { type: 'connect' as const, id: randomUUID(), from: steps[at]!, to }
      draw('designer', link, minutes(nowMs, 50 - at))
    })
  })
}
