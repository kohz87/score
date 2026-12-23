// A tree of files as rows on screen: which rows there are, in which order, and what a key does. Pure, and it knows neither
// chats nor agents: Files of the chat panel (RT.U1-18) uses it, and Code (RT.U4-7) can.

export type TreeItem = {
  /** Unique in the whole tree. */
  id: string
  name: string
  kind: 'folder' | 'file' | 'link'
  /** A folder's content; undefined: not read yet. */
  children?: readonly TreeItem[] | undefined
  /** A folder that couldn't be read says why. */
  problem?: string | undefined
  /** Said under a folder's content: what isn't listed. */
  notes?: readonly string[]
  /** Whether a folder nobody opened or closed yet is open. */
  open?: boolean
  /** The children stay in the order given (jobs, newest first). */
  ordered?: boolean
  size?: number | null
  at?: string
  /** Who made it, as it is shown. */
  by?: string
  /** A dot file: drawn quieter. */
  hidden?: boolean
  /** It is known to be no longer there. */
  gone?: boolean
}

export type SortBy = 'name' | 'time'

export type TreeView = {
  /** Folders the person opened (true) or closed (false). */
  opened: ReadonlyMap<string, boolean>
  sort: SortBy
  /** Typed text: only files and folders with it in their name, and the way to them. */
  filter: string
  /** Folders whose whole content is asked for, however long. */
  whole: ReadonlySet<string>
}

export type TreeRow = {
  id: string
  depth: number
  /** The folder it lies in; null at the top. */
  parent: string | null
  /** Its place among its neighbours, from 1, and how many they are. */
  place: number
  count: number
} & (
  | { type: 'item'; item: TreeItem; open: boolean }
  /** Pressed: the rest of a long folder. */
  | { type: 'more'; folder: string; left: number }
  | { type: 'retry'; folder: string; text: string }
  | { type: 'note'; text: string }
)

/** Rows of one folder before "Show N more": a folder of an agent may hold thousands. */
export const FOLDER_ROWS = 300

export const parentPath = (path: string) => path.split('/').slice(0, -1).join('/')

/**
 * The tree of files that are known by their path only: a folder for each part of a path, once, and each file once, also
 * when two of them have one path. Ids start with `prefix`.
 */
export function treeOfPaths(
  files: readonly { path: string; item: TreeItem }[],
  prefix: string,
): TreeItem[] {
  type Folder = { item: TreeItem; children: TreeItem[] }
  const top: TreeItem[] = []
  const folders = new Map<string, Folder>()
  const inside = (path: string): TreeItem[] => {
    if (path === '') return top
    const seen = folders.get(path)
    if (seen) return seen.children
    const children: TreeItem[] = []
    const name = path.slice(path.lastIndexOf('/') + 1)
    const item: TreeItem = { id: `${prefix}${path}/`, name, kind: 'folder', children, open: true }
    if (name.startsWith('.')) item.hidden = true
    folders.set(path, { item, children })
    inside(parentPath(path)).push(item)
    return children
  }
  for (const { path, item } of files) inside(parentPath(path)).push(item)
  return top
}

/** When the newest file inside was made. */
function newest(item: TreeItem): string {
  if (item.at !== undefined) return item.at
  let at = ''
  for (const child of item.children ?? []) {
    const own = newest(child)
    if (own > at) at = own
  }
  return at
}

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Folders first, then by name, or the newest first. */
export function sorted(items: readonly TreeItem[], sort: SortBy): TreeItem[] {
  const rank = (item: TreeItem) => (item.kind === 'folder' ? 0 : 1)
  const times = new Map(sort === 'time' ? items.map((item) => [item, newest(item)]) : [])
  return [...items].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (times.get(b) ?? '').localeCompare(times.get(a) ?? '') ||
      names.compare(a.name, b.name) ||
      a.id.localeCompare(b.id),
  )
}

const holds = (name: string, filter: string) => name.toLowerCase().includes(filter)

/** What is left of the items under a filter; a folder whose own name has the text keeps all it holds. */
function filtered(items: readonly TreeItem[], filter: string): TreeItem[] {
  return items.flatMap((item): TreeItem[] => {
    if (holds(item.name, filter)) return [item]
    if (item.kind !== 'folder' || !item.children) return []
    const children = filtered(item.children, filter)
    return children.length > 0 ? [{ ...item, children, notes: [] }] : []
  })
}

/** The rows on screen, from the top down. */
export function treeRows(items: readonly TreeItem[], view: TreeView): TreeRow[] {
  const filter = view.filter.trim().toLowerCase()
  const rows: TreeRow[] = []
  const level = (
    list: readonly TreeItem[],
    depth: number,
    parent: TreeItem | null,
    ordered: boolean,
  ) => {
    const all = ordered ? list : sorted(list, view.sort)
    const id = parent?.id ?? null
    const shown = view.whole.has(id ?? '') ? all : all.slice(0, FOLDER_ROWS)
    const left = all.length - shown.length
    const notes = parent?.notes ?? []
    const count = shown.length + (left > 0 ? 1 : 0) + notes.length
    let place = 0
    const at = () => ({ depth, parent: id, place: ++place, count })
    for (const item of shown) {
      const folder = item.kind === 'folder'
      // Under a filter the way to what was found is open; a folder found by its own name is as the person left it.
      const way = filter !== '' && !holds(item.name, filter)
      const open = folder && (way || (view.opened.get(item.id) ?? item.open ?? false))
      rows.push({ id: item.id, ...at(), type: 'item', item, open })
      if (!open) continue
      const only = { depth: depth + 1, parent: item.id, place: 1, count: 1 }
      if (item.problem !== undefined)
        rows.push({
          ...{ id: `${item.id}?retry`, ...only },
          ...{ type: 'retry', folder: item.id, text: item.problem },
        })
      else if (item.children === undefined)
        rows.push({ id: `${item.id}?note`, ...only, type: 'note', text: 'Loading…' })
      else if (item.children.length === 0 && !item.notes?.length)
        rows.push({ id: `${item.id}?note`, ...only, type: 'note', text: 'Empty folder' })
      else level(item.children, depth + 1, item, item.ordered ?? false)
    }
    if (left > 0)
      rows.push({ id: `${id ?? ''}?more`, ...at(), type: 'more', folder: id ?? '', left })
    notes.forEach((text, index) =>
      rows.push({ id: `${id}?note${index}`, ...at(), type: 'note', text }),
    )
  }
  level(filter === '' ? items : filtered(items, filter), 0, null, true)
  return rows
}

/** The row's folders from the top, then the row itself. */
export function trailOf(rows: readonly TreeRow[], id: string | null): TreeRow[] {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const trail: TreeRow[] = []
  for (let row = id === null ? undefined : byId.get(id); row;) {
    trail.unshift(row)
    row = row.parent === null ? undefined : byId.get(row.parent)
  }
  return trail
}

export type TreeAct = { to: number } | { press: number } | { toggle: number }

/** What a key does on the row at `index` (the pattern of a tree: arrows, Home, End, Enter, a letter); null: nothing. */
export function treeKey(rows: readonly TreeRow[], index: number, key: string): TreeAct | null {
  const row = rows[index]
  if (!row) return null
  const folder = row.type === 'item' && row.item.kind === 'folder'
  const open = folder && row.open
  const last = rows.length - 1
  switch (key) {
    case 'ArrowDown':
      return { to: Math.min(index + 1, last) }
    case 'ArrowUp':
      return { to: Math.max(index - 1, 0) }
    case 'Home':
      return { to: 0 }
    case 'End':
      return { to: last }
    case 'ArrowRight':
      if (!folder) return null
      return open ? { to: Math.min(index + 1, last) } : { toggle: index }
    case 'ArrowLeft': {
      if (open) return { toggle: index }
      const parent = rows.findIndex((other) => other.id === row.parent)
      return parent === -1 ? null : { to: parent }
    }
    case 'Enter':
    case ' ':
      return { press: index }
  }
  if ([...key].length !== 1) return null
  const letter = key.toLowerCase()
  for (let step = 1; step <= rows.length; step++) {
    const at = (index + step) % rows.length
    const other = rows[at]!
    if (other.type === 'item' && other.item.name.toLowerCase().startsWith(letter)) return { to: at }
  }
  return null
}
