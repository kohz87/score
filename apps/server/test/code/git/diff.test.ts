import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { dir } from '../../db-helpers.ts'
import { kinds, refusal, seen, work } from './helpers.ts'

const lines = (text: string) => text.split('\n').filter((line) => /^[+-][^+-]/.test(line))

test('a diff of each side, of a new, a moved and a removed file', async () => {
  const at = work(dir)
  at.put('a.txt', 'staged\n')
  at.run('add', 'a.txt')
  at.put('a.txt', 'after\n')
  const text = async (name: string, staged = false) => {
    const diff = await at.git.diff(at.folder, name, staged)
    return diff.kind === 'text' ? diff.diff : diff.kind
  }
  expect(lines(await text('a.txt', true))).toEqual(['-a', '+staged'])
  expect(lines(await text('a.txt'))).toEqual(['-staged', '+after'])
  at.put('-new', 'one\n')
  const index = fs.readFileSync(path.join(at.root, '.git/index'))
  expect(await text('-new')).toContain('+++ b/-new\n@@ -0,0 +1 @@\n+one\n')
  expect(fs.readFileSync(path.join(at.root, '.git/index'))).toEqual(index)
  at.run('mv', 'b.txt', 'c.txt')
  expect(await text('c.txt', true)).toContain('rename from b.txt\nrename to c.txt\n')
  expect(await refusal(text('c.txt'))).toMatch(/^404/)
  expect(await refusal(text('nothing'))).toMatch(/^404/)
  // The name is one file, never a pattern or a folder.
  at.put('dir/x', 'x')
  for (const name of ['*', 'dir', '.', ':/']) expect(await refusal(text(name))).toMatch(/^404/)
  fs.rmSync(path.join(at.root, 'a.txt'))
  expect(lines(await text('a.txt'))).toEqual(['-staged'])
})

test('binary, too large, a submodule: said, not shown', async () => {
  const at = work(dir)
  at.put('photo.png', Buffer.from([1, 0, 2]))
  at.put('big.txt', 'x\n'.repeat(250_000))
  at.put('exact.txt', 'y'.repeat(300_000))
  const kind = async (name: string) => (await at.git.diff(at.folder, name, false)).kind
  expect(await kind('photo.png')).toBe('binary')
  expect(await kind('big.txt')).toBe('too_large')
  expect(await kind('exact.txt')).toBe('text')
  at.put('inner/file', 'x')
  at.run('-C', 'inner', 'init', '-q')
  at.run('-C', 'inner', 'add', '.')
  at.run('-C', 'inner', 'commit', '-qm', 'Inner')
  const state = await at.state()
  expect(state.changes.find(({ path: name }) => name === 'inner/')).toMatchObject({
    submodule: true,
  })
  expect(await kind('inner/')).toBe('submodule')
  for (const act of [at.git.stage, at.git.discard])
    expect(await refusal(act(at.folder, seen(state, 'inner/')))).toMatch(/^409.*repository of its/)
  expect(at.text('inner/file')).toBe('x')
})

test('a file whose name says that it holds a key: no diff and no copy of it, also under its old name', async () => {
  const at = work(dir)
  at.put('.env', 'SECRET-VALUE is quite long\nand has lines\n')
  at.put('keys/server.key', 'SECRET')
  at.run('add', '-f', '.')
  at.run('commit', '-qm', 'Keys')
  at.put('keys/server.key', 'SECRET2')
  at.run('mv', '.env', 'notes.txt')
  at.put('notes.txt', 'SECRET-VALUE is quite long\nand has lines!\n')
  at.run('add', 'notes.txt')
  const state = await at.state()
  expect(kinds(state)['notes.txt']).toBe('renamed staged')
  for (const [name, staged] of [
    ['keys/server.key', false],
    ['notes.txt', true],
  ] as const) {
    expect(await refusal(at.git.diff(at.folder, name, staged))).toMatch(/^403 blocked/)
    expect(await refusal(at.git.discard(at.folder, seen(state, name)))).toMatch(/^403 blocked/)
  }
  expect(fs.existsSync(path.join(at.home, 'code'))).toBe(false)
  expect(at.text('keys/server.key')).toBe('SECRET2')
})

test('what can’t be seen in a diff is written out', async () => {
  const at = work(dir)
  at.put('a.txt', 'a\u202eb\u001b[31mc\u200b\t\r\n')
  const diff = await at.git.diff(at.folder, 'a.txt', false)
  expect(diff.kind === 'text' && lines(diff.diff)).toEqual([
    '-a',
    '+a<U+202E>b<U+001B>[31mc<U+200B>\t<U+000D>',
  ])
  at.put('new.txt', 'one\r\ntwo\r\n')
  const all = await at.git.diff(at.folder, 'new.txt', false)
  expect(all.kind === 'text' && lines(all.diff)).toEqual(['+one', '+two'])
})
