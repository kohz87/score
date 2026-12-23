import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { FileIcon } from './FileIcon.tsx'
import { treeKey, type TreeItem, type TreeRow } from './tree-model.ts'
import './file-tree.css'

/** Folders and files as a tree: one stop for Tab, the keys of a tree, a press opens. What the rows are is `treeRows`'s. */
export function FileTree({
  label,
  rows,
  current,
  selected,
  meta,
  onCurrent,
  onToggle,
  onOpen,
  onMore,
  onRetry,
}: {
  label: string
  rows: readonly TreeRow[]
  /** The row Tab comes to; the first when it is none of these. */
  current: string | null
  /** The file that is open beside the tree. */
  selected?: string | null
  /** The quiet line under a name; without it the rows are one line high. */
  meta?: (item: TreeItem) => ReactNode
  onCurrent: (id: string) => void
  onToggle: (id: string, open: boolean) => void
  onOpen: (item: TreeItem) => void
  /** Show the whole of a long folder ('' for the top). */
  onMore: (folder: string) => void
  onRetry: (folder: string) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const stop = Math.max(
    0,
    rows.findIndex((row) => row.id === current),
  )

  function toggle(row: TreeRow) {
    if (row.type === 'item') onToggle(row.id, !row.open)
  }
  function press(row: TreeRow) {
    onCurrent(row.id)
    if (row.type === 'more') onMore(row.folder)
    else if (row.type === 'retry') onRetry(row.folder)
    else if (row.type === 'item') {
      if (row.item.kind === 'folder') toggle(row)
      else onOpen(row.item)
    }
  }
  function onKeyDown(event: KeyboardEvent, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const act = treeKey(rows, index, event.key)
    if (act === null) return
    event.preventDefault()
    if ('press' in act) press(rows[act.press]!)
    else if ('toggle' in act) toggle(rows[act.toggle]!)
    else {
      onCurrent(rows[act.to]!.id)
      ;(box.current?.children[act.to] as HTMLElement | undefined)?.focus()
    }
  }

  return (
    <div ref={box} className="file-tree" role="tree" aria-label={label}>
      {rows.map((row, index) => (
        <div
          key={row.id}
          role="treeitem"
          className="file-tree-row"
          data-files-row={row.id}
          data-type={row.type}
          data-hidden={row.type === 'item' && row.item.hidden ? '' : undefined}
          data-gone={row.type === 'item' && row.item.gone ? '' : undefined}
          aria-level={row.depth + 1}
          aria-posinset={row.place}
          aria-setsize={row.count}
          aria-selected={row.id === selected}
          aria-expanded={row.type === 'item' && row.item.kind === 'folder' ? row.open : undefined}
          tabIndex={index === stop ? 0 : -1}
          style={{ '--depth': row.depth } as React.CSSProperties}
          onClick={() => press(row)}
          onFocus={() => {
            if (row.id !== current) onCurrent(row.id)
          }}
          onKeyDown={(event) => onKeyDown(event, index)}
        >
          {row.type === 'item' ? <ItemRow row={row} meta={meta} /> : <OtherRow row={row} />}
        </div>
      ))}
    </div>
  )
}

function ItemRow({
  row,
  meta,
}: {
  row: Extract<TreeRow, { type: 'item' }>
  meta: ((item: TreeItem) => ReactNode) | undefined
}) {
  const { item } = row
  const line = meta?.(item)
  return (
    <>
      <span className="file-tree-turn" data-open={row.open || undefined} aria-hidden="true">
        {item.kind === 'folder' && (
          <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor">
            <path d="M4.25 2.5 7.75 6l-3.5 3.5" strokeWidth="1.5" />
          </svg>
        )}
      </span>
      <FileIcon name={item.name} kind={item.kind} />
      <span className="file-tree-words">
        <span className="file-tree-name" title={item.name}>
          {item.name}
        </span>
        {line && <span className="file-tree-meta">{line}</span>}
      </span>
    </>
  )
}

function OtherRow({ row }: { row: Exclude<TreeRow, { type: 'item' }> }) {
  return (
    <>
      <span className="file-tree-turn" aria-hidden="true" />
      <span className="file-tree-other">
        {row.type === 'more' ? `Show ${row.left} more` : row.text}
        {row.type === 'retry' && <span className="file-tree-again"> Try again</span>}
      </span>
    </>
  )
}
