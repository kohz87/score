import {
  BOARD_CHANGES_PER_REQUEST,
  type Board,
  type BoardChangeRequest,
  type BoardChanges,
  type BoardChangesResponse,
  type BoardUndoRequest,
  type BoardUndoResponse,
  type StoredBoardChange,
  type StreamEvent,
} from '@score/contract'
import { ApiError } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { shifted, type Box, type Point } from './board-geometry.ts'
import { dropped } from './board-group.ts'
import {
  answered,
  ended,
  loaded,
  marked,
  modelOf,
  received,
  sendable,
  type BoardModel,
  type Drag,
  type Pull,
} from './board-model.ts'
import { keep, readKept, type BoardStorage } from './board-store.ts'
import { viewOf, type BoardView } from './board-view.ts'
import { nextUndo, runTakenBack, takenBack, undoAnswered, type Act } from './undo-list.ts'

// One open board (RT.U2-4): loads it, listens for its changes, and sends one's own, one batch at a time. Everything it
// touches is handed in, so that its tests decide what arrives when.

export interface BoardApi {
  load(boardId: string): Promise<Board>
  since(boardId: string, seq: number): Promise<BoardChanges>
  send(boardId: string, changes: BoardChangeRequest[]): Promise<BoardChangesResponse>
  undo(boardId: string, request: BoardUndoRequest): Promise<BoardUndoResponse>
}
export interface BoardDeps {
  api: BoardApi
  stream: {
    subscribe(listener: (event: StreamEvent) => void): () => void
    /** Every time the connection is there again, or may have missed something. */
    onControl(listener: () => void): () => void
  }
  storage: BoardStorage | null
  /** One's own last acts of each board, for as long as the tab stands. */
  acts?: Map<string, readonly Act[]>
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
/** Arrow keys held down are one move, sent this long after the last one. */
export const NUDGE_ENDS = 400
/** The button that takes back what an agent drew. */
export const RUN_SHOWN = 60_000

/** The request itself is refused: the same again would be too. */
const isRefusal = (error: unknown): error is ApiError =>
  error instanceof ApiError && [400, 413, 422].includes(error.status)
const isGone = (error: unknown) => error instanceof ApiError && error.status === 404

interface Nudged {
  /** Which cards, and whether it is a size that changes. */
  what: string
  from: ReadonlyMap<string, Box>
  end: () => void
  done: () => void
}

export type BoardSession = ReturnType<typeof createBoardSession>

export function createBoardSession(
  boardId: string,
  { api, stream, storage, acts, later }: BoardDeps,
) {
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
  /** The cards that keys are moving, or the one they make larger or smaller, and how they were. */
  let nudged: Nudged | undefined
  /** Told when an undo went through. */
  const undone = new Map<string, () => void>()
  const runs = new Map<string, { seq: number; end: () => void }>()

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
    if (model && model.acts !== old?.acts) acts?.set(boardId, model.acts)
    listeners.forEach((listener) => listener())
  }
  const change = (act: (model: BoardModel) => BoardModel) => {
    if (!state.model) return
    const model = act(state.model)
    if (model !== state.model) put({ model })
  }

  function tryLater() {
    // A page that was left goes on only for what isn't on the server yet.
    if (retry || (!live && !state.model?.waiting.some(({ seq }) => seq === undefined))) return
    retry = later(
      () => {
        retry = undefined
        void again()
      },
      Math.min(RETRY_MOST, RETRY_FIRST * 2 ** failures++),
    )
  }
  async function again() {
    if (!live) return flush()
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
      // Somebody may have deleted it while it was on its way.
      if (mine !== run || state.phase === 'deleted') return
      const known = state.model
      // Events may have overtaken it.
      const model = known
        ? board.seq < known.server.seq
          ? known
          : loaded(known, board)
        : // A text that was being typed when the page went is saved now.
          ended(modelOf(board, { ...readKept(storage, boardId), acts: acts?.get(boardId) ?? [] }))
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
    watchRuns(model)
    if (gap) void ask()
    // A number may have come that a typed text waited for.
    void flush()
  }

  /** Each button goes a minute after the agent's last change. */
  function watchRuns(model: BoardModel) {
    for (const { runId, seq } of model.runs) {
      const known = runs.get(runId)
      if (!live || known?.seq === seq) continue
      known?.end()
      const end = later(() => {
        runs.delete(runId)
        change((now) => ({
          ...now,
          runs: now.runs.filter((run) => run.runId !== runId || run.undoId !== undefined),
        }))
      }, RUN_SHOWN)
      runs.set(runId, { seq, end })
    }
  }

  /** The event of what was just answered follows at once. When it doesn't, the browser asks. */
  function expect(seq: number) {
    failures = 0
    if (state.trouble) put({ trouble: false, error: null })
    if (live && !late && state.model!.server.seq < seq)
      late = later(() => {
        late = undefined
        if (live && state.model!.server.seq < seq) void ask()
      }, EVENT_LATE)
  }

  /** The arrow keys rest: where the card is now is one move. */
  function letGo() {
    if (!nudged) return
    const { from, end, done } = nudged
    nudged = undefined
    end()
    change((model) => dropped(model, from))
    done()
  }

  /** What a key moved or made larger is so at once, and is let go when no other key follows. */
  function hold(what: string, from: ReadonlyMap<string, Box>, drag: () => Drag, done: () => void) {
    if (nudged && nudged.what !== what) letGo()
    nudged?.end()
    const end = later(() => {
      letGo()
      void flush()
    }, NUDGE_ENDS)
    nudged = { what, from: nudged?.from ?? from, end, done }
    change((model) => ({ ...model, drag: drag() }))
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
      return flushUndo()
    }
    sending = true
    change((model) => marked(model, batch))
    try {
      const { seq, results } = await api.send(boardId, batch)
      if (results.length !== batch.length) throw new Error('Not every change was answered.')
      change((model) =>
        batch.reduce((next, { changeId }, at) => answered(next, changeId, results[at]!), model),
      )
      expect(seq)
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

  /** Once all changes are there: what is to be taken back, one after the other. */
  async function flushUndo(): Promise<void> {
    const request = nextUndo(state.model!)
    if (!request) return
    sending = true
    const { changeId } = request
    try {
      const answer = await api.undo(boardId, request)
      change((model) => undoAnswered(model, request, answer))
      if (answer.undone.length) undone.get(changeId)?.()
      expect(answer.seq)
    } catch (error) {
      if (!isRefusal(error)) {
        sending = false
        return failed(error)
      }
      change((model) => undoAnswered(model, request, error.message))
    }
    undone.delete(changeId)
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
      letGo()
      // What waits is sent from here now, so the page that comes next can't treat it as something that never left.
      change((model) => {
        const { waiting, ...next } = ended(model)
        return { ...next, drag: null, waiting: waiting.map((one) => ({ ...one, sent: true })) }
      })
      live = false
      run++
      release.forEach((end) => end())
      retry?.()
      late?.()
      retry = late = undefined
      runs.forEach(({ end }) => end())
      runs.clear()
      void flush()
    },
    retry() {
      if (state.phase === 'failed') put({ phase: 'loading', error: null })
      failures = 0
      void again()
    },
    /** One's own act: on the screen at once, then on its way. */
    act(act: (model: BoardModel) => BoardModel) {
      letGo()
      change(act)
      void flush()
    },
    /** A key moves the cards. */
    nudge(ids: Iterable<string>, by: Point, done: () => void) {
      const now = new Map(
        [...ids].flatMap((id) => {
          const card = state.view?.byId.get(id)
          return card ? [[id, card] as const] : []
        }),
      )
      if (now.size)
        hold(JSON.stringify([...now.keys()]), now, () => ({ places: shifted(now, by) }), done)
    },
    /** A key makes the card, which was `from`, larger or smaller; one that changes the height keeps the width of the key before. */
    resize(pull: Pull, from: Box, done: () => void) {
      const before = () => {
        const drag = state.model?.drag
        return drag && 'w' in drag && drag.id === pull.id ? drag : {}
      }
      hold(`size ${pull.id}`, new Map([[pull.id, from]]), () => ({ ...before(), ...pull }), done)
    },
    /** Takes back one's own last act; what is still being typed or moved is that act. `done` when it is taken back. */
    undo(done: () => void) {
      letGo()
      const undoId = newId()
      let took = false
      change((model) => {
        const now = ended(model)
        const next = takenBack(now, undoId)
        took = next !== now
        return next
      })
      // One that never left is taken back already.
      if (state.model?.acts.some((act) => act.undoId === undoId)) undone.set(undoId, done)
      else if (took) done()
      void flush()
    },
    undoRun(runId: string, done: () => void) {
      const undoId = newId()
      undone.set(undoId, done)
      change((model) => runTakenBack(model, runId, undoId))
      void flush()
    },
  }
}
