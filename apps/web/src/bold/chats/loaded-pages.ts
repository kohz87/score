import { useEffect, useSyncExternalStore } from 'react'

/**
 * The older pages a chat's stream has loaded, by room: their cursors only. Activity reads the same pages from the
 * query cache, so it asks the server for nothing the room has not already read.
 */
const NONE: readonly string[] = []
const loaded = new Map<string, readonly string[]>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function publish(roomId: string, cursors: readonly string[] | null) {
  if (cursors?.length) loaded.set(roomId, cursors)
  else loaded.delete(roomId)
  listeners.forEach((listener) => listener())
}

/** The stream's side: say which older pages are on screen, and forget them when it goes. */
export function useReportOlder(roomId: string, older: readonly string[]): void {
  useEffect(() => {
    publish(roomId, older)
    return () => publish(roomId, null)
  }, [older, roomId])
}

export function useLoadedOlder(roomId: string): readonly string[] {
  return useSyncExternalStore(subscribe, () => loaded.get(roomId) ?? NONE)
}
