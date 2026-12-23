import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { OpenFolder } from '../../../src/code/folders.ts'
import { createReviewGit } from '../../../src/code/git/review-git.ts'
import { dir } from '../../db-helpers.ts'
import { NO_ROWS, refusal, work, type Work } from './helpers.ts'

// What "Ask reviewer" asks of Git, with real Git (RT.U4-9).

function review(name = 'one') {
  const at = work(path.join(fs.realpathSync(dir), name))
  const git = createReviewGit({ sandbox: at.box, rows: NO_ROWS, sleep: async () => undefined })
  const folder = at.folder as OpenFolder
  return { ...at, folder, git, id: (ref: string) => at.run('rev-parse', ref).trim() }
}
/** All that lies in the folder now, as a commit on `feed`; `main` has one of its own since. */
function commit(at: Pick<Work, 'run'>, message = 'Feed') {
  at.run('add', '-A', '-f')
  at.run('commit', '-qm', message)
}

test('the newest commit of a branch, and none for a name that is no branch or no name', async () => {
  const at = review()
  at.run('tag', 'v1')
  expect(await at.git.tip(at.folder, 'main')).toBe(at.id('HEAD'))
  for (const name of ['v1', 'nothing', '-x', 'HEAD', '../main', '']) {
    expect(await at.git.tip(at.folder, name), name).toBeNull()
  }
})

test('only what the branch changed since it left the other, whatever kind of change it is', async () => {
  const at = review()
  const { root, put, run } = at
  put('gone.txt', 'gone\n')
  put('old name.txt', 'one\ntwo\nthree\nfour\n')
  put('was-file', 'text\n')
  commit(at, 'More')
  run('switch', '-qc', 'feed')
  put('a.txt', 'changed\n')
  put('é/ü.txt', 'new\n')
  put('picture.bin', Buffer.from([0, 1, 2, 3]))
  // A line of a file that looks like Git's own.
  put(
    'traps.txt',
    'x\rdiff --git a/no b/no\ndiff --git a/no b/no\nBinary files a/x and b/x differ\n',
  )
  fs.rmSync(path.join(root, 'gone.txt'))
  fs.rmSync(path.join(root, 'was-file'))
  fs.symlinkSync('a.txt', path.join(root, 'was-file'))
  run('mv', 'old name.txt', 'new name.txt')
  commit(at)
  const tip = at.id('HEAD')
  run('switch', '-q', 'main')
  put('b.txt', 'only on main\n')
  commit(at, 'Main went on')

  // The folder's own order of files and look of a diff change nothing.
  fs.writeFileSync(path.join(root, 'order'), 'z*\n')
  run('config', 'diff.orderFile', path.join(root, 'order'))
  run('config', 'diff.noprefix', 'true')
  run('config', 'diff.renames', 'false')
  const before = run('status', '--porcelain')
  const changes = (await at.git.changes(at.folder, 'main', tip))!
  const by = new Map(changes.map((change) => [change.path, change]))
  expect([...by.keys()].sort()).toEqual(
    ['a.txt', 'gone.txt', 'new name.txt', 'picture.bin', 'traps.txt', 'was-file', 'é/ü.txt'].sort(),
  )
  expect(by.get('a.txt')!.diff).toContain('\n-a\n+changed\n')
  expect(by.get('é/ü.txt')!.diff).toContain('\n+new\n')
  expect(by.get('gone.txt')!.diff).toContain('\n-gone\n')
  expect(by.get('new name.txt')).toMatchObject({ from: 'old name.txt' })
  expect(by.get('picture.bin')!.diff).toBeNull()
  expect(by.get('traps.txt')!.diff).toContain('+Binary files a/x and b/x differ')
  expect(by.get('traps.txt')!.diff).not.toContain('changed')
  // One that went and one that came, together under the one name.
  expect(by.get('was-file')!.diff!.match(/^diff --git /gm)).toHaveLength(2)
  expect(run('status', '--porcelain')).toBe(before)
})

test('no changes, no such branch, and nothing in common', async () => {
  const at = review()
  const tip = at.id('HEAD')
  expect(await at.git.changes(at.folder, 'main', tip)).toEqual([])
  expect(await at.git.changes(at.folder, 'nothing', tip)).toBeNull()
  expect(await at.git.changes(at.folder, 'main', 'a'.repeat(40))).toBeNull()
  expect(await at.git.changes(at.folder, '--all', tip)).toBeNull()
  expect(await at.git.changes(at.folder, 'main', '--all')).toBeNull()
  at.run('switch', '-q', '--orphan', 'alone')
  at.put('c.txt', 'c\n')
  commit(at)
  expect(await at.git.changes(at.folder, 'main', at.id('HEAD'))).toBeNull()
})

test('a change too large to show is still named, and the small ones after it keep their text', async () => {
  const at = review()
  at.run('switch', '-qc', 'feed')
  at.put('large.txt', 'a line of text\n'.repeat(100_000))
  at.put('small.txt', 'small\n')
  commit(at)
  const changes = (await at.git.changes(at.folder, 'main', at.id('HEAD')))!
  expect(changes.map(({ path: name, diff }) => [name, diff === null])).toEqual([
    ['large.txt', true],
    ['small.txt', false],
  ])
})

test('files as the commit has them, not as they lie there; what isn’t a text or isn’t there is left out', async () => {
  const at = review()
  at.put('é.txt', 'grün\n')
  at.put('b.bin', Buffer.from([0, 255]))
  at.put('sub/c.txt', 'c\n')
  commit(at)
  const id = at.id('HEAD')
  at.put('a.txt', 'later\n')
  const files = await at.git.filesAt(at.folder, id, [
    ...[
      'é.txt',
      'a.txt',
      'a.txt',
      'b.bin',
      'sub',
      'nothing',
      '../a.txt',
      './a.txt',
      '/a.txt',
      'a.txt\nb.txt',
      '',
    ],
  ])
  expect([...files]).toEqual([
    ['é.txt', 'grün\n'],
    ['a.txt', 'a\n'],
  ])
  expect(await at.git.filesAt(at.folder, id, [])).toEqual(new Map())
  expect(await refusal(at.git.filesAt(at.folder, 'HEAD', ['a.txt']))).toMatch(/^400 /)
})

test('property: every changed file is told once, with the text of its own diff', async () => {
  let run = 0
  const name = fc
    .stringMatching(/^[a-z "'\\é-][a-z "'\\é-]{0,6}$/)
    .filter((n) => n.trim() === n && !n.startsWith('-'))
  const text = fc.stringMatching(/^(?:(?:[ab]|diff --git |\r|@@ |--- ){0,4}\n?){0,4}$/)
  await fc.assert(
    fc.asyncProperty(fc.dictionary(name, text, { minKeys: 1, maxKeys: 5 }), async (files) => {
      const at = review(`p${(run += 1)}`)
      at.run('switch', '-qc', 'feed')
      for (const [file, content] of Object.entries(files))
        at.put(`new/${file}`, `${file}:${content}`)
      commit(at)
      const id = at.id('HEAD')
      const changes = (await at.git.changes(at.folder, 'main', id))!
      const names = Object.keys(files).map((file) => `new/${file}`)
      expect(changes.map((change) => change.path).sort()).toEqual(names.sort())
      for (const { path: file, diff } of changes) {
        const added = diff!.split('\n').filter((line) => line.startsWith('+')).slice(1) // prettier-ignore
        // How a "\r" is written there is `diffText`'s, and tested there.
        const plain = (words: string) => words.replaceAll(/\r|<U\+000D>/g, '')
        const back = added.map((line) => line.slice(1)).join('\n')
        expect(plain(back)).toBe(
          plain(`${file.slice(4)}:${files[file.slice(4)]}`.replace(/\n$/, '')),
        )
      }
      const texts = await at.git.filesAt(at.folder, id, names)
      expect(Object.fromEntries([...texts])).toEqual(
        Object.fromEntries(Object.entries(files).map(([file, content]) => [`new/${file}`, `${file}:${content}`])), // prettier-ignore
      )
    }),
    { numRuns: 15 },
  )
}, 60_000)
