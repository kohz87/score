import type { QueryClient } from '@tanstack/react-query'
import type { StreamSource } from './stream.ts'

const watched = new WeakMap<QueryClient, Map<string, { count: number; end: () => void }>>()

/**
 * Reads a list again when an event of `type` says so, and when the stream is back after a break; once for the window, however
 * many places show the list. `before` runs first at each event.
 */
export function watchList(
  client: QueryClient,
  stream: StreamSource,
  { queryKey, type, before }: { queryKey: readonly string[]; type: string; before?: () => void },
): () => void {
  const lists = watched.get(client) ?? new Map<string, { count: number; end: () => void }>()
  watched.set(client, lists)
  const known = lists.get(type)
  if (known) known.count += 1
  else {
    const anew = () => void client.invalidateQueries({ queryKey })
    const ends = [
      stream.subscribe((event) => {
        if (event.type !== type) return
        before?.()
        anew()
      }),
      stream.onControl(({ first }) => {
        if (!first) anew()
      }),
    ]
    lists.set(type, { count: 1, end: () => ends.forEach((end) => end()) })
  }
  return () => {
    const now = lists.get(type)
    if (!now || --now.count > 0) return
    lists.delete(type)
    now.end()
  }
}
