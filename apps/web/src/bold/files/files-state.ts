import { useCallback, useState } from 'react'
import type { SortBy } from '../../components/file-tree/tree-model.ts'

/** Whose files are shown: what the chat made, or the folder of one of its agents. */
export type FilesScope = 'chat' | { agentId: string }

/** Where a person is in Files. It outlives the tab, so that the way back from a file leads to the same place. */
export type FilesState = {
  scope: FilesScope
  opened: ReadonlyMap<string, boolean>
  whole: ReadonlySet<string>
  sort: SortBy
  filter: string
  current: string | null
  /** The row of the file that was opened last. */
  picked: string | null
  scroll: number
}

const START: FilesState = {
  scope: 'chat',
  opened: new Map(),
  whole: new Set(),
  sort: 'name',
  filter: '',
  current: null,
  picked: null,
  scroll: 0,
}

export type FilesPlace = { state: FilesState; change: (patch: Partial<FilesState>) => void }

/** One place for each chat; another chat begins anew. */
export function useFilesPlace(chat: string | null): FilesPlace {
  const [kept, setKept] = useState({ chat, state: START })
  if (kept.chat !== chat) setKept({ chat, state: START })
  const change = useCallback(
    (patch: Partial<FilesState>) =>
      setKept((now) => ({ ...now, state: { ...now.state, ...patch } })),
    [],
  )
  return { state: kept.chat === chat ? kept.state : START, change }
}
