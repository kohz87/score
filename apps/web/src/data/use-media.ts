import { createContext, useContext, useSyncExternalStore } from 'react'

export const PHONE_QUERY = '(width < 600px)'
const PHONE_SCREEN = 600

/** The window whose size the queries measure: the Customizer's preview frame has its own (PLAN 9.4). */
export const MediaWindow = createContext<Window | null>(null)

// jsdom has no matchMedia; treat that as "no match" (desktop layout).
const match = (query: string, win: Window = window) =>
  typeof win.matchMedia === 'function' ? win.matchMedia(query) : null

export function useMediaQuery(query: string): boolean {
  const win = useContext(MediaWindow) ?? window
  return useSyncExternalStore(
    (notify) => {
      const list = match(query, win)
      list?.addEventListener('change', notify)
      return () => list?.removeEventListener('change', notify)
    },
    () => match(query, win)?.matches ?? false,
    () => false,
  )
}

/**
 * A real phone, held any way: touch is the main pointer and the shorter side of its screen is a phone's. The window says nothing of it:
 * it is narrow on a zoomed computer or a tablet in split screen, and wide on a phone held sideways.
 */
export function useTouchPhone(): boolean {
  const { screen } = useContext(MediaWindow) ?? window
  const touch = useMediaQuery('(pointer: coarse)')
  return touch && Math.min(screen.width, screen.height) < PHONE_SCREEN
}
