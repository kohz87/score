import { createContext, useContext } from 'react'

/** Where the talk stands beside the files: its change card then leads into them instead of repeating their lines. */
export interface CodeHere {
  /** Whether a folder, by any of its refs, is the one that is open. */
  isHere: (ref: string | null) => boolean
  /** Shows what the run of this message changed in one file. */
  onChanges: (messageId: string, path: string) => void
}
export const CodeHereContext = createContext<CodeHere | null>(null)
export const useCodeHere = () => useContext(CodeHereContext)
