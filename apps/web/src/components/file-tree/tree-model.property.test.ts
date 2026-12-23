import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  FOLDER_ROWS,
  parentPath,
  sorted,
  trailOf,
  treeKey,
  treeOfPaths,
  treeRows,
  type TreeItem,
  type TreeView,
} from './tree-model.ts'

// U18-d: the tree is the tree of the paths. U18-e: a key always leads to a row that is there.

const part = fc.constantFrom('a', 'b', 'Notes', '.hidden', 'ä 1', '10', '9')
const paths = fc.array(
  fc.array(part, { minLength: 1, maxLength: 4 }).map((p) => p.join('/')),
  {
    maxLength: 25,
  },
)
const fileOf = (path: string, index: number) => ({
  path,
  item: {
    ...{ id: `f${index}`, name: path.slice(path.lastIndexOf('/') + 1), kind: 'file' as const },
    at: `2026-12-23T08:00:${String((index * 7) % 60).padStart(2, '0')}.000Z`,
  },
})
const view = (patch: Partial<TreeView> = {}): TreeView => ({
  ...{ opened: new Map(), sort: 'name', filter: '', whole: new Set() },
  ...patch,
})

function walk(
  items: readonly TreeItem[],
  above = '',
): { files: [string, string][]; folders: string[] } {
  const files: [string, string][] = []
  const folders: string[] = []
  for (const item of items) {
    const path = above + item.name
    if (item.kind === 'file') files.push([item.id, path])
    else {
      const inside = walk(item.children!, `${path}/`)
      folders.push(path, ...inside.folders)
      files.push(...inside.files)
    }
  }
  return { files, folders }
}

test('every file lies once at its own path, and the folders are the beginnings of the paths, each once', () => {
  fc.assert(
    fc.property(paths, (all) => {
      const files = all.map(fileOf)
      const tree = walk(treeOfPaths(files, 'x:'))
      expect(tree.files.toSorted()).toEqual(
        files.map(({ item, path }) => [item.id, path]).toSorted(),
      )
      const wanted = new Set<string>()
      for (const path of all)
        for (let up = parentPath(path); up !== ''; up = parentPath(up)) wanted.add(up)
      expect(tree.folders.toSorted()).toEqual([...wanted].toSorted())
    }),
    { numRuns: 300 },
  )
})

test('the rows are the open part of the tree: no row without its folder above it, nothing left out or twice', () => {
  fc.assert(
    fc.property(
      paths,
      fc.func(fc.boolean()),
      fc.constantFrom('name', 'time'),
      (all, isOpen, sort) => {
        const items = treeOfPaths(all.map(fileOf), 'x:')
        const folders = walk(items).folders
        const opened = new Map(folders.map((path) => [`x:${path}/`, isOpen(path)]))
        const rows = treeRows(items, view({ opened, sort: sort as 'name' | 'time' }))
        expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length)
        rows.forEach((row, index) => {
          const above = rows.slice(0, index).findLast((other) => other.depth < row.depth)
          expect(row.parent).toBe(above?.id ?? null)
          expect(trailOf(rows, row.id)).toHaveLength(row.depth + 1)
          const level = rows.filter((other) => other.parent === row.parent)
          expect([row.count, row.place]).toEqual([level.length, level.indexOf(row) + 1])
        })
        const shut = folders.filter((path) => !opened.get(`x:${path}/`))
        const seen = all.filter((path) => !shut.some((folder) => path.startsWith(`${folder}/`)))
        expect(rows.filter((row) => row.type === 'item' && row.item.kind === 'file')).toHaveLength(
          seen.length,
        )
      },
    ),
    { numRuns: 300 },
  )
})

test('a filter leaves exactly the files with the text in their name or in a folder of theirs', () => {
  fc.assert(
    fc.property(paths, fc.constantFrom('a', 'NOTES', '1', '.h', 'zz'), (all, filter) => {
      const rows = treeRows(treeOfPaths(all.map(fileOf), 'x:'), view({ filter: ` ${filter} ` }))
      const got = rows.flatMap((row) =>
        row.type === 'item' && row.item.kind === 'file' ? [row.id] : [],
      )
      const wanted = all.flatMap((path, index) =>
        path.split('/').some((name) => name.toLowerCase().includes(filter.toLowerCase()))
          ? [`f${index}`]
          : [],
      )
      expect(got.toSorted()).toEqual(wanted.toSorted())
    }),
    { numRuns: 300 },
  )
})

test('whatever keys are pressed, the focus is on a row that is there', () => {
  const key = fc.constantFrom(
    ...['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' ', 'n', 'Tab'],
  )
  fc.assert(
    fc.property(paths, fc.array(key, { maxLength: 40 }), (all, keys) => {
      const items = treeOfPaths(all.map(fileOf), 'x:')
      const opened = new Map<string, boolean>()
      let id: string | undefined = treeRows(items, view())[0]?.id
      for (const pressed of keys) {
        const rows = treeRows(items, view({ opened }))
        const index = rows.findIndex((row) => row.id === id)
        if (id !== undefined) expect(index).toBeGreaterThanOrEqual(0)
        const act = treeKey(rows, index, pressed)
        if (act === null) continue
        if ('to' in act) id = rows[act.to]!.id
        else if ('toggle' in act) {
          const row = rows[act.toggle]!
          if (row.type === 'item') opened.set(row.id, !row.open)
        } else expect(rows[act.press]).toBeDefined()
      }
    }),
    { numRuns: 200 },
  )
})

test('arrows open, go in, go out and close; a letter finds the next name with it', () => {
  const items = treeOfPaths(['docs/a.md', 'docs/b.md', 'zebra.md'].map(fileOf), 'x:')
  const open = treeRows(items, view())
  const shut = treeRows(items, view({ opened: new Map([['x:docs/', false]]) }))
  expect(treeKey(shut, 0, 'ArrowRight')).toEqual({ toggle: 0 })
  expect(treeKey(open, 0, 'ArrowRight')).toEqual({ to: 1 })
  expect(treeKey(open, 2, 'ArrowLeft')).toEqual({ to: 0 })
  expect(treeKey(open, 0, 'ArrowLeft')).toEqual({ toggle: 0 })
  expect(treeKey(open, 0, 'z')).toEqual({ to: 3 })
  expect(treeKey(open, 3, 'Enter')).toEqual({ press: 3 })
  expect(treeKey([], 0, 'Enter')).toBeNull()
})

test('by name counts as people do and by time is the newest first, folders above files', () => {
  const items = treeOfPaths(['10.md', '9.md', 'old/x.md', 'new/x.md'].map(fileOf), 'x:')
  expect(sorted(items, 'name').map((one) => one.name)).toEqual(['new', 'old', '9.md', '10.md'])
  expect(sorted(items, 'time').map((one) => one.name)).toEqual(['new', 'old', '9.md', '10.md'])
  const times = treeOfPaths(['a.md', 'b.md'].map(fileOf), 'x:')
  expect(sorted(times, 'time').map((one) => one.name)).toEqual(['b.md', 'a.md'])
})

test('a very long folder shows its beginning and one row for the rest; a folder not read, empty or broken says so', () => {
  const long = treeOfPaths(
    Array.from({ length: FOLDER_ROWS + 2 }, (_, i) => fileOf(`${i}.md`, i)),
    'x:',
  )
  const rows = treeRows(long, view())
  expect(rows).toHaveLength(FOLDER_ROWS + 1)
  expect(rows.at(-1)).toMatchObject({ type: 'more', folder: '', left: 2 })
  expect(treeRows(long, view({ whole: new Set(['']) }))).toHaveLength(FOLDER_ROWS + 2)
  const folder = (id: string, rest: Partial<TreeItem>): TreeItem => ({
    ...{ id, name: id, kind: 'folder', open: true },
    ...rest,
  })
  const said = treeRows(
    [folder('a', {}), folder('b', { children: [] }), folder('c', { problem: 'No access.' })],
    view(),
  )
  expect(said.flatMap((row) => ('text' in row ? [row.text] : []))).toEqual([
    ...['Loading…', 'Empty folder', 'No access.'],
  ])
})
