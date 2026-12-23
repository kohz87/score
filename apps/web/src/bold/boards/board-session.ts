import {
  BOARD_CHANGES_PER_REQUEST,
  type Board,
  type BoardChangeRequest,
  type BoardChanges,
  type BoardChangesResponse,
  type StoredBoardChange,
  type StreamEvent,
} from '@score/contract'
import { ApiError } from '../../data/api.ts'
import {
  answered,
  ended,
  loaded,
  marked,
  modelOf,
  received,
  sendable,
  type BoardModel,
} from './board-model.ts'
import { keep, readKept, type BoardStorage } from './board-store.ts'
import { viewOf, type BoardView } from './board-view.ts'

// One open board (RT.U2-4): loads it, listens for its changes, and sends one's own, one batch at a time. Everything it
// touches is handed in, so that its tests decide what arrives when.

export interface BoardApi {
  load(boardId: string): Promise<Board>
  since(boardId: string, seq: number): Promise<BoardChanges>
  send(boardId: string, changes: BoardChangeRequest[]): Promise<BoardChangesResponse>
}
export interface BoardDeps {
  api: BoardApi
  stream: {
    subscribe(listener: (event: StreamEvent) => void): () => void
    /** Every time the connection is there again, or may have missed something. */
    onControl(listener: () => void): () => void
  }
  storage: BoardStorage | null
  /** Runs it later; the answer stops it. */
  later(run: () => void, ms: number): () => void
}

export type BoardPhase = 'loading' | 'ready' | 'failed' | 'deleted'
export interface BoardState {
  phase: BoardPhase
  /** Why it couldn't be loaded, or why nothing can be sent. */
  error: unknown
  /** The last request didn't get through; it is tried again. */
  trouble: boolean
  model: BoardModel | null
  view: BoardView | null
}

const RETRY_FIRST = 1_000
const RETRY_MOST = 30_000
/** After an answer the event follows at once. When it doesn't, the browser asks. */
const EVENT_LATE = 2_000

/** The request itself is refused: the same again would be too. */
const isRefusal = (error: unknown): error is ApiError =>
  error instanceof ApiError && [400, 413, 422].includes(error.status)
const isGone = (error: unknown) => error instanceof ApiError && error.status === 404

export type BoardSession = ReturnType<typeof createBoardSession>

export function createBoardSession(boardId: string, { api, stream, storage, later }: BoardDeps) {
  let state: BoardState = {
    ...{ phase: 'loading', error: null, trouble: false, model: null, view: null },
  }
  const listeners = new Set<() => void>()
  let live = false
  /** Goes up with each start, so that an answer to the page before it is dropped. */
  let run = 0
  /** The start whose board is on its way; 0 for none. */
  let loading = 0
  let early: StoredBoardChange[] = []
  let sending = false
  let asking = false
  let askAgain = false
  /** After a refused batch they go one by one, so that only the wrong one is refused. */
  let one = false
  let failures = 0
  let retry: (() => void) | undefined
  let late: (() => void) | undefined
  let release: (() => void)[] = []

  function put(next: Partial<BoardState>) {
    const { model } = next
    const old = state.model
    state = { ...state, ...next, ...(model ? { view: viewOf(model) } : {}) }
    // A page that was left writes nothing: the one that is open now may have written since.
    if (!live) return
    if (
      model &&
      (model.waiting !== old?.waiting ||
        model.questions !== old.questions ||
        model.draft !== old.draft)
    )
      keep(storage, boardId, model)
    listeners.forEach((listener) => listener())
  }
  const change = (act: (model: BoardModel) => BoardModel) => {
    if (!state.model) return
    const model = act(state.model)
    if (model !== state.model) put({ model })
  }

  function tryLater() {
    if (!live || retry) return
    retry = later(
      () => {
        retry = undefined
        void again()
      },
      Math.min(RETRY_MOST, RETRY_FIRST * 2 ** failures++),
    )
  }
  async function again() {
    if (state.phase === 'ready') {
      await Promise.all([ask(), flush()])
    } else if (state.phase !== 'deleted') await load()
  }
  const failed = (error: unknown) => {
    if (isGone(error)) return put({ phase: 'deleted' })
    put({ trouble: true, error })
    tryLater()
  }

  async function load() {
    if (loading === run) return
    const mine = (loading = run)
    try {
      const board = await api.load(boardId)
      if (mine !== run) return
      const known = state.model
      // Events may have overtaken it.
      const model = known
        ? board.seq < known.server.seq
          ? known
          : loaded(known, board)
        : // A text that was being typed when the page went is saved now.
          ended(modelOf(board, readKept(storage, boardId)))
      put({ phase: 'ready', error: null, trouble: false, model })
      failures = 0
      const waited = early
      early = []
      take(waited)
      await flush()
    } catch (error) {
      if (mine !== run) return
      if (isGone(error)) return put({ phase: 'deleted' })
      if (state.model) return failed(error)
      put({ phase: 'failed', error })
      tryLater()
    } finally {
      if (loading === mine) loading = 0
    }
  }

  function take(changes: readonly StoredBoardChange[]) {
    if (!state.model) return
    const { model, gap } = received(state.model, changes)
    if (model !== state.model) put({ model })
    if (gap) void ask()
    // A number may have come that a typed text waited for.
    void flush()
  }

  /** Asks for the changes after the last one it knows. */
  async function ask(): Promise<void> {
    if (asking) {
      askAgain = true
      return
    }
    asking = true
    const mine = run
    try {
      do {
        askAgain = false
        const since = state.model!.server.seq
        const missed = await api.since(boardId, since)
        if (mine !== run) return
        if (missed.reset) {
          const board = await api.load(boardId)
          if (mine !== run) return
          put({ model: loaded(state.model!, board) })
          askAgain = true
        } else {
          take(missed.changes)
          if (missed.changes.length && state.model!.server.seq < missed.seq) askAgain = true
        }
        if (state.trouble && !sending) put({ trouble: false, error: null })
      } while (askAgain)
    } catch (error) {
      if (mine === run) failed(error)
    } finally {
      asking = false
    }
  }

  async function flush(): Promise<void> {
    if (sending || !state.model || state.phase !== 'ready') return
    const batch = sendable(state.model, one ? 1 : BOARD_CHANGES_PER_REQUEST)
    if (batch.length === 0) {
      one = false
      return
    }
    sending = true
    change((model) => marked(model, batch))
    try {
      const { seq, results } = await api.send(boardId, batch)
      if (results.length !== batch.length) throw new Error('Not every change was answered.')
      change((model) =>
        batch.reduce((next, { changeId }, at) => answered(next, changeId, results[at]!), model),
      )
      failures = 0
      if (state.trouble) put({ trouble: false, error: null })
      if (live && !late && state.model.server.seq < seq)
        late = later(() => {
          late = undefined
          if (live && state.model!.server.seq < seq) void ask()
        }, EVENT_LATE)
    } catch (error) {
      if (!isRefusal(error)) {
        sending = false
        return failed(error)
      }
      if (batch.length > 1) one = true
      else {
        const reason = error.message
        change((model) => answered(model, batch[0]!.changeId, { status: 'refused', reason }))
      }
    }
    sending = false
    return flush()
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    start() {
      live = true
      run++
      early = []
      release = [
        stream.subscribe((event) => {
          if (event.type === 'board.upserted' && event.data.id === boardId && event.data.deleted)
            return put({ phase: 'deleted' })
          if (event.type !== 'board.changed' || event.data.boardId !== boardId) return
          // The board that is on its way may be older than this.
          if (state.phase === 'ready') take(event.data.changes)
          else early.push(...event.data.changes)
        }),
        stream.onControl(() => {
          failures = 0
          retry?.()
          retry = undefined
          void again()
        }),
      ]
      void load()
    },
    /** The page goes: what was typed is saved, and what waits is still sent, but nothing is listened to any more. */
    stop() {
      change((model) => ({ ...ended(model), drag: null }))
      live = false
      run++
      release.forEach((end) => end())
      retry?.()
      late?.()
      retry = late = undefined
      void flush()
    },
    retry() {
      if (state.phase === 'failed') put({ phase: 'loading', error: null })
      failures = 0
      void again()
    },
    /** One's own act: on the screen at once, then on its way. */
    act(act: (model: BoardModel) => BoardModel) {
      change(act)
      void flush()
    },
  }
}
