import { execFileSync } from 'node:child_process'
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { FILE_SCRIPT } from '../../src/runtimes/score/tools/file-script.ts'
import { FILE_WORDS } from '../../src/runtimes/score/tools/file-tools.ts'
import { filesIn, folder, programSandbox, sha } from './files-helpers.ts'

// RT-runtime.md 13 #14, with the real program and real links.

const CANARY = 'canary outside the workspace\n'
let root: string
let outside: string
beforeEach(() => {
  root = folder()
  outside = folder('outside-')
  writeFileSync(join(outside, 'canary.txt'), CANARY)
  writeFileSync(join(outside, 'config'), CANARY)
})
const untouched = () => {
  expect(readdirSync(outside).sort()).toEqual(['canary.txt', 'config'])
  for (const name of ['canary.txt', 'config'])
    expect(sha(readFileSync(join(outside, name)))).toBe(sha(CANARY))
}

test.each<[string, string, () => void]>([
  [
    'the file itself',
    'notes.txt',
    () => symlinkSync(join(outside, 'canary.txt'), join(root, 'notes.txt')),
  ],
  ['a folder in the middle', 'docs/canary.txt', () => symlinkSync(outside, join(root, 'docs'))],
  [
    'a folder further down',
    'a/b/canary.txt',
    () => {
      mkdirSync(join(root, 'a'))
      symlinkSync(outside, join(root, 'a/b'))
    },
  ],
  ["the workspace's .git", '.git/config', () => symlinkSync(outside, join(root, '.git'))],
  ['a circle', 'loop/x', () => symlinkSync('loop', join(root, 'loop'))],
  [
    'a link that stays inside',
    'near.txt',
    () => {
      writeFileSync(join(root, 'real.txt'), 'x')
      symlinkSync('real.txt', join(root, 'near.txt'))
    },
  ],
  [
    'a second hard link',
    'hard.txt',
    () => linkSync(join(outside, 'canary.txt'), join(root, 'hard.txt')),
  ],
])('refused, and nothing outside is touched: %s', async (_, path, make) => {
  make()
  const files = filesIn(root)
  const refused = { state: 'error', text: FILE_WORDS.link }
  expect(await files.read(path)).toEqual(refused)
  // Nothing is written in a `.git`, link or not.
  const git = { state: 'error', text: "Score doesn't change files inside .git for an agent." }
  const unwritten = path.startsWith('.git/') ? git : refused
  expect(await files.write(path, 'taken over')).toEqual(unwritten)
  expect(await files.edit(path, 'canary', 'taken over')).toEqual(unwritten)
  expect(await files.search('canary', path)).toEqual(refused)
  expect((await files.search('canary')).text).toBe('Nothing was found.')
  untouched()
})

test('a folder of the path that is swapped for a link again and again never leads outside', async () => {
  const inside = 'inside the workspace\n'
  mkdirSync(join(root, 'docs'))
  writeFileSync(join(root, 'docs/canary.txt'), inside)
  symlinkSync(outside, join(root, 'link'))
  let going = true
  let swaps = 0
  const turn = () => new Promise((next) => setImmediate(next))
  let aside = 0
  /** A write makes the folder when it looks in the moment without one: that folder is put aside. */
  const move = (from: string, to: string) => {
    for (;;) {
      try {
        renameSync(join(root, from), join(root, to))
        return
      } catch (error) {
        if (!existsSync(join(root, to))) throw error
        renameSync(join(root, to), join(root, `aside-${(aside += 1)}`))
      }
    }
  }
  const swapping = (async () => {
    while (going) {
      renameSync(join(root, 'docs'), join(root, 'real'))
      move('link', 'docs')
      await turn()
      renameSync(join(root, 'docs'), join(root, 'link'))
      move('real', 'docs')
      swaps += 1
      await turn()
    }
  })()
  swapping.catch(() => undefined)
  const answers: string[] = []
  try {
    await Promise.all(
      [0, 1].map(async (worker) => {
        const files = filesIn(root, programSandbox(root), `run-${worker}`)
        for (let i = 0; i < 12; i++) {
          answers.push((await files.read('docs/canary.txt')).text)
          answers.push((await files.write('docs/canary.txt', inside)).text)
          answers.push((await files.write(`docs/new-${worker}-${i}.txt`, inside)).text)
          answers.push((await files.search('canary')).text)
        }
      }),
    )
  } finally {
    going = false
    await swapping
  }
  expect(swaps).toBeGreaterThan(10)
  expect(answers.join('\n')).not.toContain('outside')
  untouched()
}, 60_000)

test('without O_NOFOLLOW the same request does reach outside: the tests above can fail', async () => {
  symlinkSync(join(outside, 'canary.txt'), join(root, 'notes.txt'))
  const open = FILE_SCRIPT.replaceAll('| O_NOFOLLOW', '')
  expect(open).not.toBe(FILE_SCRIPT)
  expect((await filesIn(root, programSandbox(root, open)).read('notes.txt')).text).toContain(CANARY)
})

test('a pipe, a socket, a device and a folder are no ordinary files, and none of them hangs', async () => {
  execFileSync('mkfifo', [join(root, 'pipe')])
  mkdirSync(join(root, 'folder'))
  const server = createServer()
  await new Promise<void>((ready) => server.listen(join(root, 'socket'), ready))
  try {
    const files = filesIn(root)
    const refused = { state: 'error', text: FILE_WORDS.not_a_file }
    for (const path of ['pipe', 'socket', 'folder', '', 'pipe/below']) {
      expect([path, await files.read(path)]).toEqual([path, refused])
      expect([path, await files.write(path, 'x')]).toEqual([path, refused])
    }
    expect(await files.search('x')).toEqual({ state: 'ok', text: 'Nothing was found.' })
    expect(existsSync(join(root, 'pipe'))).toBe(true)
  } finally {
    await new Promise((closed) => server.close(closed))
  }
  expect((await filesIn('/dev').read('null')).text).toBe(FILE_WORDS.not_a_file)
})

test('a workspace that is a link itself is refused', async () => {
  symlinkSync(outside, join(root, 'workspace'))
  expect((await filesIn(join(root, 'workspace')).read('canary.txt')).state).toBe('error')
  untouched()
})
