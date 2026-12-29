import { createContext, useEffect, useSyncExternalStore } from 'react'

/** Whether Results is beside the chat: in sight, behind another tab, or not there at all. */
export type ResultsPlace = 'seen' | 'behind' | 'away'
export const ResultsPlaceContext = createContext<ResultsPlace>('away')

let shown = false
const watching = new Set<() => void>()
/** The whole list over the page, wherever it is asked for. */
export function showSteps(on: boolean): void {
  shown = on
  for (const tell of watching) tell()
}
const subscribe = (tell: () => void) => {
  watching.add(tell)
  return () => void watching.delete(tell)
}
export const useStepsShown = () => useSyncExternalStore(subscribe, () => shown)
/** Another chat: the list was that of the one before. */
export const useStepsOf = (chat: string) => useEffect(() => () => showSteps(false), [chat])
