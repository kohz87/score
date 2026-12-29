import { QueryClient } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { StreamClient } from './stream.ts'
import type {
  StreamQueryDefinition,
  StreamQueryHandle,
  StreamQueryRegistry,
  StreamQueryState,
} from './resync.ts'

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
  })
}

export const StreamContext = createContext<{
  client: StreamClient
  queries: StreamQueryRegistry
} | null>(null)

export function useStream() {
  const context = useContext(StreamContext)
  if (!context) throw new Error('StreamContext is missing')
  return context.client
}

/** The stream when one is provided (the look runtime also works in tests without it). */
export function useOptionalStream() {
  return useContext(StreamContext)?.client ?? null
}

/** After the connection was lost and is back: what was told meanwhile may never come, as when Score was killed. */
export function useOnReconnect(look: () => void) {
  const stream = useStream()
  useEffect(
    () =>
      stream.onControl(({ frame, first }) => {
        if (frame.type === 'stream.hello' && !first) look()
      }),
    [look, stream],
  )
}

export function useStreamQuery<T>(definition: StreamQueryDefinition<T>) {
  const context = useContext(StreamContext)
  if (!context) throw new Error('StreamContext is missing')
  const handle = context.queries.register(definition)
  return useSyncExternalStore(handle.subscribe, handle.getSnapshot)
}

/** Several queries as one store; the list of states stays the same one until a state changes. */
function together<T>(handles: readonly StreamQueryHandle<T>[]) {
  let last: readonly StreamQueryState<T>[] = []
  return {
    subscribe(listener: () => void) {
      const stops = handles.map((handle) => handle.subscribe(listener))
      return () => stops.forEach((stop) => stop())
    },
    getSnapshot() {
      const now = handles.map((handle) => handle.getSnapshot())
      if (now.length !== last.length || now.some((state, index) => state !== last[index]))
        last = now
      return last
    },
  }
}

/** The states of several stream queries, in their order. Pass the same list as long as it means the same queries. */
export function useStreamQueryList<T>(
  definitions: readonly StreamQueryDefinition<T>[],
): readonly StreamQueryState<T>[] {
  const queries = useContext(StreamContext)?.queries
  if (!queries) throw new Error('StreamContext is missing')
  const all = useMemo(
    () => together(definitions.map((definition) => queries.register(definition))),
    [definitions, queries],
  )
  return useSyncExternalStore(all.subscribe, all.getSnapshot)
}

/** Reads what will be shown next while the page still waits for something else, so the two don't wait in turn. Draws nothing. */
export function useReadAhead<T>(definition: StreamQueryDefinition<T> | null) {
  const queries = useContext(StreamContext)?.queries
  useEffect(
    () => (definition ? queries?.register(definition).subscribe(() => undefined) : undefined),
    [definition, queries],
  )
}

/** Re-reads a stream query from the server, for state its events cannot derive on their own. */
export function useStreamQueryRefetch<T>(definition: StreamQueryDefinition<T>) {
  const context = useContext(StreamContext)
  if (!context) throw new Error('StreamContext is missing')
  const handle = context.queries.register(definition)
  return handle.refetch
}
