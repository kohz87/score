import { createContext } from 'react'

/** What the shell offers beside its destinations. Null on a phone, where both are in More. */
export type ShellTools = {
  searchOpen: boolean
  openSearch: () => void
  /** Null: the server offers no terminal. */
  openTerminal: (() => void) | null
}

export const ShellToolsContext = createContext<ShellTools | null>(null)
