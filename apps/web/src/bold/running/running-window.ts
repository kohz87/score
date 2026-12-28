import { useEffect, useSyncExternalStore } from 'react'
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

const lists = new Set<() => void>()
/** The strip opens its list over the chat when the card asks for the rest. */
export function useListAsked(open: () => void): void {
  useEffect(() => {
    lists.add(open)
    return () => void lists.delete(open)
  }, [open])
}
/** False: there is no strip, so the card has to show the rest itself. */
export function askForList(): boolean {
  for (const open of lists) open()
  return lists.size > 0
}
