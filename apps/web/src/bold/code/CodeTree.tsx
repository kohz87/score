import { useRef, useState, type KeyboardEvent } from 'react'
import { treeKey, type TreeItem, type TreeRow } from '../../components/file-tree/tree-model.ts'
import { DotsIcon } from '../room/menu-primitives.tsx'
import { EntryMenu, type EntryAct } from './EntryMenu.tsx'
import type { CodeTreeState } from './use-code-tree.ts'

export interface Entry {
  path: string
  kind: 'folder' | 'file'
}
const entryOf = ({ id, kind }: TreeItem): Entry => ({
  path: id,
  kind: kind === 'folder' ? 'folder' : 'file',
})

/** Files and folders with the keys of a tree. Changed files have Git's letter; a row's menu makes, renames and deletes. */
export function CodeTree({
  tree,
  current,
  letters,
  writable,
  onOpen,
  onAct,
}: {
  tree: CodeTreeState
  /** The file of the tab that is shown. */
  current: string | null
  letters: ReadonlyMap<string, readonly string[]>
  writable: boolean
  /** `typing`: opened with a key, so the cursor goes on into the file. */
  onOpen: (path: string, typing: boolean) => void
  onAct: (act: EntryAct, entry: Entry) => void
}) {
  const { rows } = tree
  const box = useRef<HTMLDivElement>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [menu, setMenu] = useState<Entry | null>(null)
  const isRow = (id: string | null) => rows.findIndex((row) => row.id === id)
  const stop = [isRow(focus), isRow(current), 0].find((at) => at >= 0)!

  function press(row: TreeRow, typing: boolean) {
    setFocus(row.id)
    if (row.type === 'more') tree.showAll(row.folder)
    else if (row.type === 'retry') tree.retry(row.folder)
    else if (row.type === 'item') {
      if (row.item.kind === 'folder') tree.toggle(row.id, !row.open)
      else onOpen(row.id, typing)
    }
  }
  function onKeyDown(event: KeyboardEvent, at: number) {
    const row = rows[at]!
    if (event.target !== event.currentTarget) return
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault()
      if (row.type === 'item' && writable) setMenu(entryOf(row.item))
      return
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const act = treeKey(rows, at, event.key)
    if (act === null) return
    event.preventDefault()
    if ('press' in act) press(rows[act.press]!, event.key === 'Enter')
    else if ('toggle' in act) {
      const other = rows[act.toggle]!
      if (other.type === 'item') tree.toggle(other.id, !other.open)
    } else {
      setFocus(rows[act.to]!.id)
      box.current?.querySelectorAll<HTMLElement>('[role="treeitem"]')[act.to]?.focus()
    }
  }

  return (
    <div className="code-tree-box">
      <div ref={box} role="tree" aria-label="Files" className="code-rows">
        {rows.map((row, at) => {
          const item = row.type === 'item' ? row.item : null
          const letter = item && letters.get(row.id)
          return (
            <div
              key={row.id}
              role="treeitem"
              className="code-row"
              data-row={row.id}
              data-kind={item?.kind ?? row.type}
              data-on={row.id === current || undefined}
              data-hidden={item?.hidden || undefined}
              aria-label={item ? `${item.name}${letter ? `, ${letter[1]}` : ''}` : undefined}
              aria-level={row.depth + 1}
              aria-posinset={row.place}
              aria-setsize={row.count}
              aria-selected={row.id === current}
              aria-expanded={row.type === 'item' && item?.kind === 'folder' ? row.open : undefined}
              tabIndex={at === stop ? 0 : -1}
              title={item?.name}
              style={{ '--depth': row.depth } as React.CSSProperties}
              onClick={() => press(row, false)}
              onKeyDown={(event) => onKeyDown(event, at)}
            >
              {row.type === 'item' ? (
                <>
                  {row.item.kind === 'folder' && (
                    <span
                      className="code-turn"
                      data-open={row.open ? '' : undefined}
                      aria-hidden="true"
                    />
                  )}
                  <span className="code-ell">
                    {row.item.name}
                    {row.item.kind === 'folder' && '/'}
                  </span>
                  {row.item.kind === 'link' && <span className="code-quiet">link</span>}
                  {letter && (
                    <span className="code-letter" title={letter[1]} aria-hidden="true">
                      {letter[0]}
                    </span>
                  )}
                  {writable && (
                    <button
                      type="button"
                      className="code-row-more"
                      data-more={row.id}
                      tabIndex={-1}
                      aria-label={`More for ${row.item.name}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        setMenu(entryOf(row.item))
                      }}
                    >
                      <DotsIcon />
                    </button>
                  )}
                </>
              ) : (
                <span className="code-quiet">
                  {row.type === 'more' ? `Show ${row.left} more` : row.text}
                  {row.type === 'retry' && ' Try again'}
                </span>
              )}
            </div>
          )
        })}
      </div>
      {menu && (
        <EntryMenu
          key={menu.path}
          entry={menu}
          onClose={() => setMenu(null)}
          onAct={(act) => onAct(act, menu)}
        />
      )}
    </div>
  )
}
