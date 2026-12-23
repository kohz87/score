import { useLayoutEffect, useRef, useState } from 'react'
import { moveInMenu, useMenu } from '../room/menu-primitives.tsx'
import type { Entry } from './CodeTree.tsx'

export type EntryAct = 'new-file' | 'new-folder' | 'rename' | 'delete'
const WORDS: Record<EntryAct, string> = {
  ...{ 'new-file': 'New file…', 'new-folder': 'New folder…' },
  ...{ rename: 'Rename…', delete: 'Delete…' },
}
const GAP = 4

/** The menu of one row, under its ⋯; over the last rows it opens upwards. */
export function EntryMenu({
  entry,
  onAct,
  onClose,
}: {
  entry: Entry
  onAct: (act: EntryAct) => void
  onClose: () => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const close = useMenu(true, onClose, root, trigger)
  useLayoutEffect(() => {
    const menu = root.current
    const area = menu?.offsetParent
    const row = document.querySelector<HTMLElement>(`[data-row="${CSS.escape(entry.path)}"]`)
    trigger.current = row
    if (!row || !menu || !area) return
    const [from, room] = [row.getBoundingClientRect(), area.getBoundingClientRect()]
    const under = from.bottom + GAP
    const above = from.top - GAP - menu.offsetHeight
    const top = under + menu.offsetHeight > window.innerHeight && above > 0 ? above : under
    setAt({ left: GAP, top: top - room.top + area.scrollTop })
  }, [entry])
  const acts: EntryAct[] =
    entry.kind === 'folder' ? ['new-file', 'new-folder', 'rename', 'delete'] : ['rename', 'delete']
  return (
    <div
      ref={root}
      className="menu code-entry-menu"
      role="menu"
      aria-label={`Menu of ${entry.path}`}
      style={at ?? { left: 0, top: 0, visibility: 'hidden' }}
      onKeyDown={moveInMenu}
      // The menu key opens this one; when it is let go the browser would lay its own over it.
      onContextMenu={(event) => event.preventDefault()}
    >
      {acts.map((act) => (
        <button
          key={act}
          type="button"
          role="menuitem"
          className={act === 'delete' ? 'mi bad' : 'mi'}
          onClick={() => {
            close(false)
            onAct(act)
          }}
        >
          {WORDS[act]}
        </button>
      ))}
    </div>
  )
}
