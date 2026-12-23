import { createHash, randomUUID } from 'node:crypto'
import {
  BoardChangedSchema,
  boardImageSize,
  BoardSchema,
  type Board,
  type BoardChange,
  type BoardChangeRequest,
  type BoardColour,
  type BoardImage,
  type BoardNewItem,
  type StoredBoardChange,
} from '@score/contract'
import { afterEach } from 'vitest'
import { migrate, type ScoreDb } from '../../../src/db/index.ts'
import { createBoards, type Boards } from '../../../src/domain/boards/boards.ts'
import { PERSON, type Who } from '../../../src/domain/boards/apply.ts'
import { createIngest, type Ingest } from '../../../src/hub/ingest.ts'
import { insertRow, migrationDir, open } from '../../db-helpers.ts'
import { storeProfile } from '../../engines/engines-helpers.ts'

export const YOU = PERSON
export const BUILDER: Who = { kind: 'agent', id: 'builder' }
export const DESIGNER: Who = { kind: 'agent', id: 'designer' }
export const WRITERS = [YOU, BUILDER, DESIGNER]
const AT = '2026-12-23T08:00:00.000Z'
export const START = Date.parse(AT)

/** Pictures that are in the media store of every desk; the rows alone, for no test here reads a file. */
export const PICTURES: readonly BoardImage[] = [
  { mediaId: '00000000-0000-4000-a000-000000000001', w: 1_600, h: 900 },
  { mediaId: '00000000-0000-4000-a000-000000000002', w: 900, h: 1_600 },
]

export interface Desk {
  db: ScoreDb
  ingest: Ingest
  boards: Boards
  /** What the stream told, in its order. */
  told: StoredBoardChange[]
  clock: { now: number }
  /** A new empty board; the one it gave before is deleted, for there may only be 100. */
  board(): Promise<string>
}

const openIngests: Ingest[] = []
afterEach(async () => {
  for (const ingest of openIngests.splice(0)) await ingest.close()
})

/** Boards on a database of their own, with the two agents. */
export function desk(): Desk {
  const db = open()
  migrate(db, migrationDir)
  storeProfile(db, 'builder', 'score')
  storeProfile(db, 'designer', 'score')
  for (const { mediaId: id } of PICTURES)
    insertRow(db.sqlite, 'media', {
      ...{ id, sha256: createHash('sha256').update(id).digest('hex'), content_type: 'image/png' },
      ...{ size: 9, created_at: AT, last_used_at: AT, refs: 0 },
    })
  const clock = { now: START }
  const ingest = createIngest(db, { clock: () => clock.now })
  openIngests.push(ingest)
  const told: StoredBoardChange[] = []
  ingest.onCommitted((events) => {
    for (const event of events)
      if (event.type === 'board.changed') told.push(...BoardChangedSchema.parse(event.data).changes)
  })
  const boards = createBoards({ db, ingest })
  let last: string | undefined
  const board = async () => {
    if (last !== undefined) await boards.remove(last)
    last = (await boards.make('Release 2.4 plan')).id
    return last
  }
  return { db, ingest, boards, told, clock, board }
}

export const card = (over: Partial<BoardNewItem> = {}): BoardNewItem => ({
  ...{ id: randomUUID(), kind: 'sticky', x: 60, y: 90, w: 180, h: 80 },
  ...{ colour: '#ffd666' as BoardColour, text: 'Draft notes', ...over },
})
export const asked = (
  change: BoardChange,
  changeId: string = randomUUID(),
): BoardChangeRequest => ({
  changeId,
  change,
})

/** One change by itself; gives its result. */
export async function act(
  { boards }: Desk,
  boardId: string,
  by: Who,
  change: BoardChange,
  runId: string | null = null,
) {
  const { results } = await boards.change(boardId, [asked(change)], by, runId)
  return results[0]!
}
/** The same for one that must be applied; gives its number. */
export async function done(...args: Parameters<typeof act>): Promise<number> {
  const result = await act(...args)
  if (result.status !== 'applied') throw new Error(JSON.stringify(result))
  return result.seq
}

/**
 * A browser's copy, written from the contract alone and not from `apply.ts`: it knows only what it was told.
 */
export class Copy {
  seq = 0
  items = new Map<string, Board['items'][number]>()
  links = new Map<string, Board['links'][number]>()

  load(board: Board): void {
    this.seq = board.seq
    this.items = new Map(board.items.map((item) => [item.id, item]))
    this.links = new Map(board.links.map((link) => [link.id, link]))
  }

  /** False for a gap: then the browser asks for what it missed. */
  take(stored: StoredBoardChange): boolean {
    const { seq, change, by, owner, layer, within } = stored
    if (seq <= this.seq) return true
    if (seq > this.seq + 1) return false
    this.seq = seq
    switch (change.type) {
      case 'add':
        this.items.set(change.item.id, {
          ...change.item,
          ...{ textRev: seq, layer: layer!, ...(within && { within }), by: owner ?? by },
        })
        break
      case 'move':
        this.set(change.id, { x: change.x, y: change.y })
        break
      case 'size':
        this.size(change)
        break
      case 'text':
        this.set(change.id, { text: change.text, textRev: seq })
        break
      case 'layer':
        this.set(change.id, { layer: layer!, within })
        break
      case 'delete':
        this.items.delete(change.id)
        for (const { id, from, to } of [...this.links.values()])
          if (from === change.id || to === change.id) this.links.delete(id)
        break
      case 'connect':
        this.links.set(change.id, {
          ...{ id: change.id, from: change.from, to: change.to, by: owner ?? by },
        })
        break
      case 'disconnect':
        this.links.delete(change.id)
    }
    return true
  }

  /** What the change names, and an image in the proportion of its picture. */
  private size({ id, w, h, x, y }: Extract<BoardChange, { type: 'size' }>): void {
    const { image, ...old } = this.items.get(id)!
    const high = image ? boardImageSize(image, w).h : (h ?? old.h)
    this.set(id, {
      w: image ? boardImageSize(image, w).w : w,
      h: high,
      x: x ?? old.x,
      y: y ?? old.y,
    })
  }

  private set(id: string, fields: Partial<Board['items'][number]>): void {
    const item = this.items.get(id)
    if (!item) throw new Error(`A change of a card that isn't there: ${id}`)
    this.items.set(id, { ...item, ...fields })
  }

  shown() {
    return shown({
      seq: this.seq,
      items: [...this.items.values()],
      links: [...this.links.values()],
    })
  }
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1)
/** A board without its name, in an order of its own: that of the lists means nothing. */
export const shown = ({ seq, items, links }: Pick<Board, 'seq' | 'items' | 'links'>) => ({
  seq,
  items: [...items].sort(byId),
  links: [...links].sort(byId),
})
export const onServer = ({ boards }: Desk, boardId: string) =>
  shown(BoardSchema.parse(boards.read(boardId)))

/** The board built anew from its stored changes and nothing else. */
export function rebuilt({ boards }: Desk, boardId: string) {
  const copy = new Copy()
  const all: StoredBoardChange[] = []
  const { seq } = boards.read(boardId)
  // A page holds 500; each asks for the ones after the last, so none may be more than that behind.
  if (seq > 500) throw new Error('Too many changes to read them at once')
  for (const change of boards.since(boardId, 0).changes) {
    if (!copy.take(change)) throw new Error(`A gap before ${change.seq}`)
    all.push(change)
  }
  return { board: copy.shown(), all }
}
