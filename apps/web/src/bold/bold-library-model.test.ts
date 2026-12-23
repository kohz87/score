import type { KnowledgeTree } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  chipRows,
  DOCUMENTS,
  folderInForce,
  isShown,
  listEntries,
  widthOf,
} from './bold-library-model.ts'
import { linkNames, snippetLinksTo } from './knowledge-used-in.ts'

const part = fc.constantFrom('a', 'b', 'ab', 'Guides', 'x y')
const folderPath = fc.array(part, { minLength: 1, maxLength: 3 }).map((parts) => parts.join('/'))
const mtime = fc.integer({ min: 0, max: 5 }).map((day) => `2026-12-0${day + 1}T00:00:00.000Z`)

/** A tree as the server sends it: every folder of every file is listed, and its parents with it. */
const treeOf = fc
  .record({
    folders: fc.array(folderPath, { maxLength: 6 }),
    files: fc.uniqueArray(
      fc.record({
        folder: fc.option(folderPath, { nil: '' }),
        name: part,
        note: fc.boolean(),
        mtime,
      }),
      { maxLength: 8, selector: (f) => `${f.folder}/${f.name}${f.note}` },
    ),
  })
  .map(({ folders, files }) => {
    const all = new Set<string>()
    for (const folder of [...folders, ...files.map((f) => f.folder)]) {
      const parts = folder.split('/').filter(Boolean)
      parts.forEach((_, i) => all.add(parts.slice(0, i + 1).join('/')))
    }
    const path = (f: { folder: string; name: string; note: boolean }) =>
      `${f.folder ? `${f.folder}/` : ''}${f.name}${f.note ? '.md' : '.pdf'}`
    return {
      folders: [...all],
      notes: files
        .filter((f) => f.note)
        .map((f) => ({ path: path(f), title: f.name, mtime: f.mtime, lastAuthor: null })),
      documents: files.filter((f) => !f.note).map((f) => ({ path: path(f), mtime: f.mtime })),
    } as unknown as KnowledgeTree
  })

test('every folder can be reached chip by chip, and every note and file is listed there (property-tested)', () => {
  fc.assert(
    fc.property(treeOf, (tree) => {
      for (const folder of tree.folders) {
        const steps = folder.split('/')
        steps.forEach((_, i) => {
          const parent = steps.slice(0, i).join('/')
          expect(chipRows(tree.folders, parent).flat()).toContain(steps.slice(0, i + 1).join('/'))
        })
      }
      const all = listEntries(tree, '').map((entry) => entry.path)
      expect([...all].sort()).toEqual(
        [...tree.notes, ...tree.documents].map((item) => item.path).sort(),
      )
      for (const path of all) {
        const folder = path.split('/').slice(0, -1).join('/')
        expect(listEntries(tree, folder).map((entry) => entry.path)).toContain(path)
      }
      expect(
        listEntries(tree, DOCUMENTS)
          .map((entry) => entry.path)
          .sort(),
      ).toEqual(tree.documents.map((item) => item.path).sort())
    }),
  )
})

test('rows with one title are told apart by their folder, and only those (property-tested)', () => {
  fc.assert(
    fc.property(treeOf, (tree) => {
      const entries = listEntries(tree, '')
      for (const entry of entries)
        expect(entry.folder !== null).toBe(
          entries.filter((other) => other.title === entry.title).length > 1,
        )
    }),
  )
})

test('the list is only ever narrowed by a chip that exists (property-tested)', () => {
  fc.assert(
    fc.property(treeOf, fc.oneof(folderPath, fc.constantFrom('', DOCUMENTS)), (tree, chosen) => {
      const inForce = folderInForce(chosen, tree)
      expect(inForce === '' || inForce === DOCUMENTS || tree.folders.includes(inForce)).toBe(true)
      if (inForce !== '') expect(inForce).toBe(chosen)
      for (const entry of listEntries(tree, inForce))
        expect(isShown(entry.path, inForce, entry.document)).toBe(true)
    }),
  )
  // Until the tree is known the choice stands.
  expect(folderInForce('Guides', undefined)).toBe('Guides')
})

test('three columns only where each half of a split note stays readable', () => {
  expect([389, 859, 860, 1179, 1180, 2300].map(widthOf)).toEqual([
    'narrow',
    'narrow',
    'mid',
    'mid',
    'wide',
    'wide',
  ])
})

const word = fc.constantFrom('how', 'we', 'write', 'Notes', 'guide', '2.3')
const name = fc.array(word, { minLength: 1, maxLength: 4 }).map((words) => words.join(' '))
/** What the message search does to a hit: the matched words get the same brackets a link has. */
const marked = (text: string) => text.replace(/[\w.]+/g, (hit) => `[[${hit}]]`)

test('Used in counts a written link and never the mere words (property-tested)', () => {
  fc.assert(
    fc.property(name, name, (target, other) => {
      expect(snippetLinksTo(`see [[${marked(target)}]] now`, target)).toBe(true)
      expect(snippetLinksTo(`see [[${marked(target)}|this]] now`, target)).toBe(true)
      expect(snippetLinksTo(`see ${marked(target)} now`, target)).toBe(false)
      if (other.toLowerCase() !== target.toLowerCase())
        expect(snippetLinksTo(`see [[${marked(other)}]] now`, target)).toBe(false)
    }),
  )
  // As the server answered for a full path (its marks join across the slash).
  expect(
    snippetLinksTo(
      'note [[[[Guides]]/[[How]] [[we]] [[write]] [[release]] [[notes]]]] before',
      'Guides/How we write release notes',
    ),
  ).toBe(true)
})

test('a name two notes share does not stand for either of them', () => {
  expect(linkNames('a/Plan.md', ['a/Plan.md', 'Home.md'])).toEqual(['a/Plan', 'Plan'])
  expect(linkNames('a/Plan.md', ['a/Plan.md', 'b/plan.md'])).toEqual(['a/Plan'])
  expect(linkNames('Home.md', ['Home.md'])).toEqual(['Home'])
})
