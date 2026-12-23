import {
  BoardChangesResponseSchema,
  BoardChangesSchema,
  BoardSchema,
  BoardUndoResponseSchema,
} from '@score/contract'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { apiFetch } from '../../data/api.ts'
import { useStream } from '../../data/query-client.ts'
import { createBoardSession, type BoardApi } from './board-session.ts'
import { tabStorage } from './board-store.ts'
import type { Act } from './undo-list.ts'

/** A request that hangs would hold up everything after it. */
const PATIENCE = 30_000
const path = (boardId: string) => `boards/${encodeURIComponent(boardId)}`
const signal = () => AbortSignal.timeout(PATIENCE)
/** So that Undo still knows them when somebody looks at another page and comes back. */
export const actsOfTab = new Map<string, readonly Act[]>()

export const boardApi: BoardApi = {
  load: async (id) => BoardSchema.parse(await apiFetch(path(id), { signal: signal() })),
  since: async (id, seq) =>
    BoardChangesSchema.parse(
      await apiFetch(`${path(id)}/changes?since=${seq}`, { signal: signal() }),
    ),
  send: async (id, changes) =>
    BoardChangesResponseSchema.parse(
      await apiFetch(`${path(id)}/changes`, {
        method: 'POST',
        body: JSON.stringify({ changes }),
        signal: signal(),
      }),
    ),
  undo: async (id, request) =>
    BoardUndoResponseSchema.parse(
      await apiFetch(`${path(id)}/undo`, {
        method: 'POST',
        body: JSON.stringify(request),
        signal: signal(),
      }),
    ),
}

/** One open board for as long as the component stands: give the component the board's id as its `key`. */
export function useBoard(boardId: string) {
  const stream = useStream()
  const [session] = useState(() =>
    createBoardSession(boardId, {
      api: boardApi,
      stream: {
        subscribe: (listener) => stream.subscribe(listener),
        onControl: (listener) => stream.onControl(listener),
      },
      storage: tabStorage(),
      acts: actsOfTab,
      later(run, ms) {
        const timer = window.setTimeout(run, ms)
        return () => window.clearTimeout(timer)
      },
    }),
  )
  useEffect(() => {
    session.start()
    return () => session.stop()
  }, [session])
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const connection = useSyncExternalStore(stream.status.subscribe, stream.status.getSnapshot)
  return { ...state, session, connected: connection !== 'reconnecting' && !state.trouble }
}
