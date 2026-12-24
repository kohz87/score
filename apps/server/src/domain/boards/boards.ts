import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  Board,
  BoardChangeRequest,
  BoardChanges,
  BoardChangesResponse,
  BoardSummary,
  BoardUndoResponse,
  Room,
} from '@score/contract'
import type { ScoreDb } from '../../db/index.ts'
import type { DomainEventDraft, Ingest } from '../../hub/ingest.ts'
import { assertAgentAdmits } from '../agent-lifecycle.ts'
import { readRoom } from '../rooms.ts'
import type { Who } from './apply.ts'
import { boardChat, renameBoardChats } from './board-chats.ts'
import {
  boardRow,
  changeBoard,
  changesSince,
  deleteBoard,
  listBoards,
  makeBoard,
  readBoard,
  renameBoard,
} from './store.ts'
import { undoChanges, undoRun } from './undo.ts'

/** The way in to boards, for the routes and for the tools of agents. The caller says who it is; a request never does. */
export interface Boards {
  list(): BoardSummary[]
  read(boardId: string): Board
  since(boardId: string, seq: number): BoardChanges
  make(name: string): Promise<BoardSummary>
  rename(boardId: string, name: string): Promise<BoardSummary>
  remove(boardId: string): Promise<void>
  /** The board's own chat with this agent, made when there is none. */
  chat(boardId: string, agent: { id: string; name: string }): Promise<{ room: Room; made: boolean }>
  change(
    boardId: string,
    changes: readonly BoardChangeRequest[],
    by: Who,
    runId: string | null,
  ): Promise<BoardChangesResponse>
  /** For an agent: whether it may, and what it changes, is worked out in the transaction of the write itself. */
  draw(
    boardId: string,
    by: Who,
    prepare: (sqlite: DatabaseSync) => {
      changes: readonly BoardChangeRequest[]
      runId: string | null
    },
  ): Promise<BoardChangesResponse>
  /** Changes of the caller: one, or all of one act. */
  undo(
    boardId: string,
    changeId: string,
    seqs: number | readonly number[],
    by: Who,
  ): Promise<BoardUndoResponse>
  /** Everything an agent did in one run: for the person only. */
  undoRun(boardId: string, changeId: string, runId: string): Promise<BoardUndoResponse>
}

export function createBoards({ db, ingest }: { db: ScoreDb; ingest: Ingest }): Boards {
  /** Through the one queue of writers: the events leave in the order of the numbers. */
  async function write<T>(
    apply: (sqlite: DatabaseSync, now: string) => { value: T; drafts: DomainEventDraft[] },
  ): Promise<T> {
    const made: T[] = []
    await ingest.submit({
      source: 'boards',
      // What was sent twice is found by its `changeId`, so that it gets its first answer again.
      identity: randomUUID(),
      apply({ sqlite, now }) {
        const { value, drafts } = apply(sqlite, now)
        made.push(value)
        return drafts
      },
    })
    return made[0]!
  }
  const upserted = (id: string, name: string, deleted = false): DomainEventDraft[] => [
    { type: 'board.upserted', data: { id, name, deleted } },
  ]
  const draw: Boards['draw'] = (boardId, by, prepare) =>
    write((sqlite, now) => {
      const { changes, runId } = prepare(sqlite)
      const { drafts, ...value } = changeBoard(sqlite, boardId, changes, by, runId, now)
      return { value, drafts }
    })
  return {
    list: () => db.read(listBoards),
    read: (boardId) => db.read((sqlite) => readBoard(sqlite, boardId)),
    since: (boardId, seq) => db.read((sqlite) => changesSince(sqlite, boardId, seq)),
    make: (name) =>
      write((sqlite, now) => {
        const value = makeBoard(sqlite, name, now)
        return { value, drafts: upserted(value.id, value.name) }
      }),
    rename: (boardId, name) =>
      write((sqlite, now) => {
        const from = boardRow(sqlite, boardId).name
        const value = renameBoard(sqlite, boardId, name)
        const chats = renameBoardChats(sqlite, boardId, { from, to: value.name }, now)
        return { value, drafts: [...upserted(boardId, value.name), ...chats] }
      }),
    remove: (boardId) =>
      write((sqlite, now) => ({
        value: undefined,
        drafts: upserted(boardId, deleteBoard(sqlite, boardId, now), true),
      })),
    chat: (boardId, agent) =>
      write((sqlite, now) => {
        const board = boardRow(sqlite, boardId)
        assertAgentAdmits(sqlite, agent.id)
        const { roomId, made, drafts } = boardChat(sqlite, board, agent, now)
        return { value: { room: readRoom(sqlite, roomId, now), made }, drafts }
      }),
    change: (boardId, changes, by, runId) => draw(boardId, by, () => ({ changes, runId })),
    draw,
    undo: (boardId, changeId, seqs, by) =>
      write((sqlite, now) => {
        const { drafts, ...value } = undoChanges(sqlite, boardId, [seqs].flat(), by, changeId, now)
        return { value, drafts }
      }),
    undoRun: (boardId, changeId, runId) =>
      write((sqlite, now) => {
        const { drafts, ...value } = undoRun(sqlite, boardId, runId, changeId, now)
        return { value, drafts }
      }),
  }
}
