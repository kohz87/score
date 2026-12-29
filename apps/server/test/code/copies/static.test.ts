import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'

// What only holds because nobody writes something else (decision 239).

const src = path.join(import.meta.dirname, '../../../src')
const texts = fs
  .readdirSync(path.join(src, 'code/copies'))
  .map((name) => ({ name, text: fs.readFileSync(path.join(src, 'code/copies', name), 'utf8') }))
const naming = (pattern: RegExp) =>
  texts.flatMap(({ name, text }) => (pattern.test(text) ? [name] : [])).sort()

test('one file makes and removes copies, Git runs in the box only, and nothing pushes', () => {
  // `bring-along.ts` only puts new files into a copy (decision 241; goal-place.test.ts).
  // The other one only has the file that is on its way, in Score's own folder.
  expect(naming(/\b(?:rm|rmdir|unlink|mkdir|rename|writeFile)\(/)).toEqual([
    'bring-along.ts',
    'copy-git.ts',
    'copy-place.ts',
    // Into Score's own data folder, for 30 days (decision 259; removed.test.ts).
    'copy-tree.ts',
    // Into the copy's own .git first (decision 253; packages.test.ts).
    'packages.ts',
    'removed-copies.ts',
  ])
  expect(naming(/\brm\(/)).toEqual(['copy-git.ts'])
  const git = texts.find(({ name }) => name === 'copy-git.ts')!.text
  for (const [, what] of git.matchAll(/\b(?:rm|mkdir)\((\w+)/g))
    expect(['onTheWay', 'file']).toContain(what)
  expect(naming(/child_process|remote-git|workspace\/git/)).toEqual([])
  expect(naming(/emptyAbove\(/)).toEqual(['above.ts', 'copy-place.ts'])
  expect(naming(/makeCopyFolder\(|removeCopy\(/)).toEqual(['copy-place.ts', 'work-copies.ts'])
  // A folder's number may be closed only when nothing uses it any more (`together.ts`).
  const holds = texts.filter(({ text }) => /self\/fd|\bbase\}/.test(text) && !/^\/\*\* At the same/.test(text)) // prettier-ignore
  expect(holds.map(({ name }) => name).sort()).toEqual(['bring-along.ts', 'copy-place.ts', 'copy-tree.ts', 'packages.ts', 'removed-copies.ts']) // prettier-ignore
  for (const { name, text } of holds)
    expect(text.match(/Promise\.(?:all|race|any)\(.*/g) ?? [], name).toEqual(
      // Each of these opens and closes its folder itself.
      name === 'packages.ts'
        ? ['Promise.all(names.map((name) => digestOf(root, folder, name)))', 'Promise.all([tellsOf(source, at), tellsOf(copy, at)]).catch(() => null)'] // prettier-ignore
        : [],
    )
  // The program for a person's checks is handed in by the server.
  expect(naming(/makeCheckSpawner/)).toEqual([])
})
