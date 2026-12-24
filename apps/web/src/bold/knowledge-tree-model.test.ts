import type { KnowledgeTree } from '@score/contract'
import fc from 'fast-check'
import { beforeEach, expect, test } from 'vitest'
import { folderOf } from '../routes/knowledge/knowledge-paths.ts'
import { isMemory } from '../routes/knowledge/memory/memory-places.ts'
import {
  canMoveTo,
  foldersAbove,
  movedPath,
  newestNote,
  placeIn,
  readOpen,
  tagCounts,
  treeRows,
  withTag,
  writeOpen,
} from './knowledge-tree-model.ts'

const part = fc.constantFrom('a', 'b', 'ab', 'Guides', 'Memory', 'x y')
const folderPath = fc.array(part, { minLength: 1, maxLength: 3 }).map((parts) => parts.join('/'))
const tag = fc.constantFrom('plan', 'übung', '2026', 'a-b')

/** A tree as the server sends it. */
const treeOf = fc
  .record({
    folders: fc.array(folderPath, { maxLength: 6 }),
    files: fc.uniqueArray(
      fc.record({
        folder: fc.option(folderPath, { nil: '' }),
        name: part,
        title: fc.constantFrom('Plan', 'Idea', ''),
        note: fc.boolean(),
        day: fc.integer({ min: 1, max: 9 }),
        tags: fc.uniqueArray(tag),
      }),
      { maxLength: 8, selector: (f) => `${f.folder}/${f.name}${f.note}` },
    ),
    agents: fc.uniqueArray(fc.record({ name: part, left: fc.boolean() }), {
      maxLength: 3,
      selector: ({ name }) => name,
    }),
  })
  .map(({ folders, files, agents }): KnowledgeTree => {
    const all = new Set(folders.flatMap((folder) => [...foldersAbove(`${folder}/x`)]))
    for (const file of files) for (const above of foldersAbove(`${file.folder}/x`)) all.add(above)
    all.delete('')
    const base = (f: (typeof files)[number]) => ({
      path: placeIn(f.folder, `${f.name}${f.note ? '.md' : '.pdf'}`),
      mtime: `2026-12-0${f.day}T00:00:00.000Z`,
      access: 'edit' as const,
    })
    return {
      folders: [...all],
      notes: files
        .filter((f) => f.note)
        .map((f) => ({ ...base(f), title: f.title, tags: f.tags, lastAuthor: null })),
      documents: files
        .filter((f) => !f.note)
        .map((f) => ({ ...base(f), type: 'pdf' as const, size: 1, lastAuthor: null })),
      memory: agents.map(({ name, left }) => ({ path: `Memory/${name}`, agentId: name, left })),
    } as KnowledgeTree
  })

/** Its folders, and that of each agent, whether or not it has a note. */
const foldersOf = (tree: KnowledgeTree) => {
  const agents = tree.memory.filter(({ left }) => !left).map(({ path }) => path)
  return new Set([...tree.folders, ...agents, ...(agents.length > 0 ? ['Memory'] : [])])
}

test('with every folder open each folder, note and file has one row, under its folder, counted (property-tested)', () => {
  fc.assert(
    fc.property(treeOf, (tree) => {
      const rows = treeRows(tree, foldersOf(tree))
      const files = [...tree.notes, ...tree.documents].map((item) => item.path)
      expect(rows.map((row) => row.path).sort()).toEqual([...foldersOf(tree), ...files].sort())
      rows.forEach((row, index) => {
        const parent = folderOf(row.path)
        expect(row.level).toBe(parent === '' ? 1 : parent.split('/').length + 1)
        // The folder it lies in is the nearest row above with a lower level, as a screen reader takes it.
        const above = rows.slice(0, index).findLast((other) => other.level < row.level)
        expect(above?.path ?? '').toBe(parent)
        const siblings = rows.filter((other) => folderOf(other.path) === parent)
        expect(row.siblings).toBe(siblings.length)
        expect(siblings[row.position - 1]).toBe(row)
        // Names in one folder differ, so nobody opens the wrong one.
        if (row.kind !== 'folder')
          expect(
            siblings.filter((other) => other.kind === row.kind && other.name === row.name),
          ).toHaveLength(1)
        if (row.kind === 'folder')
          expect(row.count).toBe(files.filter((path) => path.startsWith(`${row.path}/`)).length)
      })
    }),
  )
})

test('a row is in sight exactly when every folder above it is open (property-tested)', () => {
  fc.assert(
    fc.property(treeOf, fc.array(folderPath), (tree, open) => {
      const all = treeRows(tree, foldersOf(tree)).map((row) => row.path)
      const shown = treeRows(tree, new Set(open)).map((row) => row.path)
      expect(shown).toEqual(
        all.filter((path) => foldersAbove(path).every((folder) => open.includes(folder))),
      )
    }),
  )
})

test('something can be dropped wherever its path changes, and a folder never into itself (property-tested)', () => {
  fc.assert(
    fc.property(folderPath, fc.oneof(folderPath, fc.constant('')), (path, target) => {
      const inside = target === path || target.startsWith(`${path}/`)
      expect(canMoveTo(path, target)).toBe(!inside && placeIn(target, path) !== path)
    }),
  )
})

test('what follows a folder keeps its place in it, and nothing else moves (property-tested)', () => {
  fc.assert(
    fc.property(folderPath, folderPath, folderPath, (path, from, to) => {
      const moved = movedPath(path, from, to)
      if (path === from) expect(moved).toBe(to)
      else if (path.startsWith(`${from}/`))
        expect(moved).toBe(`${to}/${path.slice(from.length + 1)}`)
      else expect(moved).toBe(path)
    }),
  )
})

test('the count of a tag is the number of notes that one press shows (property-tested)', () => {
  fc.assert(
    fc.property(treeOf, (tree) => {
      const counts = tagCounts(tree.notes)
      for (const { tag, count } of counts) expect(withTag(tree.notes, tag)).toHaveLength(count)
      expect(counts.map((item) => item.count)).toEqual(
        counts.map((item) => item.count).sort((a, b) => b - a),
      )
      expect(new Set(counts.map((item) => item.tag))).toEqual(
        new Set(tree.notes.flatMap((note) => note.tags)),
      )
    }),
  )
})

test('the newest note opens by itself, one of an agent’s memory only when there is no other (property-tested)', () => {
  fc.assert(
    fc.property(treeOf, (tree) => {
      const open = tree.notes.find((note) => note.path === newestNote(tree))
      expect(open === undefined).toBe(tree.notes.length === 0)
      const shared = tree.notes.filter((note) => !isMemory(tree, note.path))
      if (open && shared.length > 0) expect(isMemory(tree, open.path)).toBe(false)
      for (const note of shared.length > 0 ? shared : tree.notes)
        expect(note.mtime <= open!.mtime).toBe(true)
    }),
  )
})

beforeEach(() => localStorage.clear())

test('open folders come back as they were, and rubbish in the store opens none', () => {
  writeOpen(new Set(['a', 'a/b']))
  expect(readOpen()).toEqual(new Set(['a', 'a/b']))
  for (const rubbish of ['{', '7', '{"a":1}', '[1,null]']) {
    localStorage.setItem('score.knowledge.open', rubbish)
    expect(readOpen()).toEqual(new Set())
  }
})

test('an agent’s folder goes by the name the agent has now', () => {
  const tree = {
    folders: [],
    notes: [],
    documents: [],
    memory: [{ path: 'Memory/builder', agentId: 'builder', left: false }],
  }
  const rows = treeRows(tree, new Set(['Memory']), new Map([['Memory/builder', 'Mason']]))
  expect(rows.map(({ path, name }) => [path, name])).toEqual([
    ['Memory', 'Memory'],
    ['Memory/builder', 'Mason'],
  ])
})
