import { useSyncExternalStore } from 'react'
import type { RunningItem } from '@score/contract'

// One window for the output, wherever it is asked for: the line it was opened from may go while the person reads.

let shown: RunningItem | null = null
const watching = new Set<() => void>()
export function showOutput(item: RunningItem | null): void {
  shown = item
  for (const tell of watching) tell()
}
const subscribe = (tell: () => void) => {
  watching.add(tell)
  return () => void watching.delete(tell)
}
export const useShownOutput = () => useSyncExternalStore(subscribe, () => shown)
