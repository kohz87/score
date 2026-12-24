import type { AgentSummary, KnowledgeTree as Tree } from '@score/contract'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { AgentGlyph } from '../components/AgentGlyph.tsx'
import { KnowledgeMenu, type KnowledgeMenuItem } from '../routes/knowledge/KnowledgeMenu.tsx'
import { folderOf } from '../routes/knowledge/knowledge-paths.ts'
import { readerOf } from '../routes/knowledge/memory/memory-places.ts'
import { FileIcon, NoteIcon } from './KnowledgeIcons.tsx'
import { treeRows, type FolderRow, type TreeRow } from './knowledge-tree-model.ts'
import type { TreeDrag } from './use-tree-drag.ts'
import type { OpenFolders } from './use-open-folders.ts'

/** Types that go together quickly find a row by its first letters. */
const TYPING_MS = 700

const openMenu = (row: HTMLElement) =>
  row.querySelector<HTMLElement>('.bold-knowledge-dots')?.click()

/** Notes and files in their folders. Arrow keys as in every tree; F2 renames or moves, the menu key opens a folder's menu. */
export function KnowledgeTree({
  tree,
  agents,
  folders,
  folder,
  active,
  drag,
  menuOf,
  onFolder,
  onOpen,
  onRename,
}: {
  tree: Tree
  /** What agents remember stands under their names, with their glyphs. */
  agents: readonly AgentSummary[]
  folders: OpenFolders
  /** The chosen folder: new notes and files go there. */
  folder: string
  active: string | null
  drag: TreeDrag
  menuOf: (row: FolderRow) => KnowledgeMenuItem[]
  onFolder: (folder: string) => void
  onOpen: (path: string) => void
  onRename: (row: TreeRow) => void
}) {
  const names = useMemo(
    () =>
      new Map(
        tree.memory.flatMap(({ path }) => {
          const reader = readerOf(tree, agents, path)
          return reader ? [[path, reader.name] as const] : []
        }),
      ),
    [tree, agents],
  )
  const rows = useMemo(() => treeRows(tree, folders.open, names), [tree, folders.open, names])
  /** Whose folder this is; undefined for every other row. */
  const ownerOf = (path: string) => {
    const reader = names.has(path) ? readerOf(tree, agents, path) : null
    return reader ? agents.find((agent) => agent.id === reader.agentId) : undefined
  }
  const root = useRef<HTMLDivElement>(null)
  // The one row that Tab reaches; without a choice the open note, else the first.
  const [reached, setReached] = useState<string | null>(null)
  const typed = useRef({ text: '', at: 0 })
  const stop = [reached, active].find((path) => path && rows.some((row) => row.path === path))
  const tabStop = stop ?? rows[0]?.path

  useEffect(() => {
    // The open note may be far down.
    root.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest' })
  }, [active])

  function focus(row: TreeRow | undefined) {
    if (!row) return
    setReached(row.path)
    const all = root.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []
    ;[...all].find((item) => item.dataset.path === row.path)?.focus()
  }
  function pick(row: TreeRow) {
    setReached(row.path)
    if (row.kind !== 'folder') return onOpen(row.path)
    folders.set(row.path, !row.open)
    onFolder(row.path)
  }
  function onKeyDown(event: KeyboardEvent<HTMLElement>, row: TreeRow, index: number) {
    // Keys pressed in a folder's menu are the menu's.
    if (event.target !== event.currentTarget) return
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault()
      return openMenu(event.currentTarget)
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const letter = event.key.length === 1 && event.key !== ' '
    if (letter) {
      const now = event.timeStamp
      const text = (now - typed.current.at < TYPING_MS ? typed.current.text : '') + event.key
      typed.current = { text, at: now }
      const start = text.length === 1 ? index + 1 : index
      focus(
        [...rows.slice(start), ...rows.slice(0, start)].find((other) =>
          other.name.toLocaleLowerCase().startsWith(text.toLocaleLowerCase()),
        ),
      )
      return
    }
    const parent = () => rows.find((other) => other.path === folderOf(row.path))
    const keys: Record<string, () => void> = {
      ArrowDown: () => focus(rows[index + 1]),
      ArrowUp: () => focus(rows[index - 1]),
      Home: () => focus(rows[0]),
      End: () => focus(rows.at(-1)),
      Enter: () => pick(row),
      ' ': () => pick(row),
      F2: () => onRename(row),
      ArrowRight: () => {
        if (row.kind !== 'folder') return
        if (!row.open) folders.set(row.path, true)
        else if (rows[index + 1]?.level === row.level + 1) focus(rows[index + 1])
      },
      ArrowLeft: () => {
        if (row.kind === 'folder' && row.open) folders.set(row.path, false)
        else focus(parent())
      },
    }
    const act = keys[event.key]
    if (!act) return
    event.preventDefault()
    act()
  }

  return (
    <div
      ref={root}
      className={`bold-knowledge-tree${drag.target === '' ? ' is-drop' : ''}`}
      role="tree"
      aria-label="Notes and files"
      {...drag.over('')}
    >
      {rows.map((row, index) => {
        const isFolder = row.kind === 'folder'
        const target = isFolder ? row.path : folderOf(row.path)
        const owner = isFolder ? ownerOf(row.path) : undefined
        return (
          <div
            key={`${row.kind}:${row.path}`}
            className={`bold-knowledge-row${isFolder ? ' is-folder' : ''}${row.path === active && !isFolder ? ' is-on' : ''}${isFolder && row.path === folder ? ' is-chosen' : ''}${isFolder && drag.target === row.path ? ' is-drop' : ''}`}
            role="treeitem"
            aria-label={isFolder ? `${row.name}, ${row.count} inside` : row.name}
            aria-level={row.level}
            aria-posinset={row.position}
            aria-setsize={row.siblings}
            aria-expanded={isFolder ? row.open : undefined}
            aria-selected={!isFolder && row.path === active}
            tabIndex={row.path === tabStop ? 0 : -1}
            title={row.path}
            data-path={row.path}
            style={{ paddingLeft: 10 + (row.level - 1) * 16 }}
            onFocus={(event) => {
              if (event.target === event.currentTarget) setReached(row.path)
            }}
            onClick={() => pick(row)}
            onKeyDown={(event) => onKeyDown(event, row, index)}
            onContextMenu={(event) => {
              if (!isFolder) return
              event.preventDefault()
              openMenu(event.currentTarget)
            }}
            {...drag.source(row.path, row.kind)}
            {...drag.over(
              target,
              isFolder && !row.open ? () => folders.set(row.path, true) : undefined,
            )}
          >
            {isFolder ? (
              <span
                className={`bold-knowledge-chev${row.open ? ' is-open' : ''}`}
                aria-hidden="true"
              />
            ) : row.kind === 'document' ? (
              <FileIcon />
            ) : (
              <NoteIcon />
            )}
            {owner && <AgentGlyph agent={owner} size="xs" decorative />}
            <span className="bold-knowledge-title">{row.name}</span>
            {isFolder && (
              <>
                <span className="bold-knowledge-count" aria-hidden="true">
                  {row.count}
                </span>
                {/* The menu is inside the row; what is done in it isn't done to the row. */}
                <span onClick={(event) => event.stopPropagation()}>
                  <KnowledgeMenu
                    label={`Folder actions for ${row.name}`}
                    name={`${row.name} actions`}
                    head={row.name}
                    reachable={row.path === tabStop}
                    items={menuOf(row)}
                  />
                </span>
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}
