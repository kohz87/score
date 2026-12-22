import fc from 'fast-check'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import type { Sandbox } from '../../src/runtimes/score/tools/sandbox.ts'
import { filesIn, folder } from './files-helpers.ts'

test('only a whole read lets write_file replace a file; edit_file needs no whole read (R3-5h)', async () => {
  const root = folder()
  const path = join(root, 'a.txt')
  const outcomes = new Set<string>()
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 6 }),
      fc.integer({ min: 1, max: 7 }),
      fc.integer({ min: 1, max: 7 }),
      async (count, offset, limit) => {
        const text = Array.from({ length: count }, (_, i) => `line ${i}\n`).join('')
        writeFileSync(path, text)
        const files = filesIn(root)
        await files.read('a.txt', offset, limit)
        const whole = offset === 1 && limit >= count
        const { state } = await files.write('a.txt', 'new')
        expect(state).toBe(whole ? 'ok' : 'error')
        outcomes.add(state)
        if (whole) return
        expect(readFileSync(path, 'utf8')).toBe(text)
        expect((await files.edit('a.txt', 'line 0', 'first')).state).toBe('ok')
        expect((await files.write('a.txt', 'new')).state).toBe('error')
      },
    ),
    { numRuns: 25 },
  )
  expect(outcomes.size).toBe(2)
}, 60_000)

test('a read whose middle was left out, or that ends at 2,000 lines, is not a whole one', async () => {
  const root = folder()
  const files = filesIn(root)
  for (const text of [`${'a'.repeat(99)}\n`.repeat(700), 'a\n'.repeat(2001)]) {
    writeFileSync(join(root, 'a.txt'), text)
    expect((await files.read('a.txt')).state).toBe('ok')
    expect((await files.write('a.txt', 'new')).text).toContain('Read this file first, all of it.')
  }
  // A whole read counts on when a part is read again.
  writeFileSync(join(root, 'a.txt'), 'one\ntwo\n')
  await files.read('a.txt')
  await files.read('a.txt', 2, 1)
  expect((await files.write('a.txt', 'new')).state).toBe('ok')
})

test('nothing is written or edited in a .git, in any case and at any depth (R3-5i)', async () => {
  const sandbox: Sandbox = {
    run: () => {
      throw new Error('nothing may run')
    },
  }
  const files = filesIn(folder(), sandbox)
  const name = fc.constantFrom('a', '.github', 'hooks', 'config', '.', 'b.git')
  const git = fc.constantFrom('.git', '.GIT', '.Git', '.giT')
  const refused = { state: 'error', text: "Score doesn't change files inside .git for an agent." }
  await fc.assert(
    fc.asyncProperty(fc.array(name), git, fc.array(name), async (before, dir, after) => {
      const path = [...before, dir, ...after].join('/')
      for (const form of [path, `/workspace/${path}`, `./${path}/`]) {
        expect(await files.write(form, 'x')).toEqual(refused)
        expect(await files.edit(form, 'x', 'y')).toEqual(refused)
      }
    }),
    { numRuns: 100 },
  )
  const root = folder()
  for (const path of ['.gitignore', '.github/a.yml', 'b.git/c', '.gitattributes'])
    expect((await filesIn(root).write(path, 'x')).state).toBe('ok')
})
