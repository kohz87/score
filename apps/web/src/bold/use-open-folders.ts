import { useEffect, useState } from 'react'
import { foldersAbove, readOpen, writeOpen } from './knowledge-tree-model.ts'

/** Which folders of the tree are open; remembered in this browser. */
export function useOpenFolders() {
  const [open, setOpen] = useState(readOpen)
  useEffect(() => writeOpen(open), [open])
  return {
    open,
    set: (folder: string, value: boolean) =>
      setOpen((current) => {
        if (current.has(folder) === value) return current
        const next = new Set(current)
        if (value) next.add(folder)
        else next.delete(folder)
        return next
      }),
    /** Opens every folder above `path`, so its row is in sight. */
    reveal: (path: string) =>
      setOpen((current) => {
        const above = foldersAbove(path)
        return above.every((folder) => current.has(folder))
          ? current
          : new Set([...current, ...above])
      }),
    /** After a move: each folder under the path it has now. */
    follow: (now: (path: string) => string) => setOpen((current) => new Set([...current].map(now))),
  }
}

export type OpenFolders = ReturnType<typeof useOpenFolders>
