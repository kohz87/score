import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { takeOut } from '../../../src/code/git/transfer-file.ts'
import type { SandboxRequest } from '../../../src/runtimes/score/tools/sandbox.ts'
import { dir } from '../../db-helpers.ts'
import { gitIn, refusal } from '../git/helpers.ts'
import { allow, elsewhere, press, serve, world, type World } from './helpers.ts'

// The file between the folder and Score, which an agent can change at any moment.

const folderOf = (at: World) => path.join(at.at.own, '.git/score-transfer')
/** Between the end of the box and Score's look at the file. */
function afterBox(at: World, act: string, work: (file: string) => void) {
  const run = at.box.run
  at.box.run = async (request: SandboxRequest) => {
    const end = await run(request)
    const asked = request.program.kind === 'program' ? request.program.stdin.toString() : ''
    if (asked.includes(`"act":"${act}"`))
      for (const name of fs.readdirSync(folderOf(at))) work(path.join(folderOf(at), name))
    return end
  }
}

const swap = (make: (file: string, at: World) => void) => (file: string, at: World) => {
  fs.rmSync(file)
  make(file, at)
}
test.each<[string, (file: string, at: World) => void, RegExp]>([
  ['broken', (file) => fs.truncateSync(file, 100), /didn’t take these commits over/],
  ['no bundle at all', (file) => fs.writeFileSync(file, 'x'), /didn’t take these commits over/],
  ['gone', (file) => fs.rmSync(file), /changed on their way/],
  [
    'a link',
    (file, at) => {
      // To the very same bundle: nothing but the link is wrong with it.
      const outside = path.join(at.at.outside, 'x')
      fs.renameSync(file, outside)
      fs.symlinkSync(outside, file)
    },
    /changed on their way/,
  ],
  ['a folder', swap((file) => fs.mkdirSync(file)), /changed on their way/],
  [
    'other commits by the same name',
    swap((file, at) => {
      at.run('commit', '-q', '--allow-empty', '-m', 'Hidden')
      at.run('bundle', 'create', '-q', file, 'refs/heads/main')
    }),
    /changed since you looked/,
  ],
])(
  'a bundle that is %s by the time Score opens it: no question, no push',
  async (_, change, said) => {
    const at = world()
    const server = serve(at)
    afterBox(at, 'pack', (file) => change(file, at))
    expect(await refusal(press(server, 'push', at))).toMatch(said)
    expect(server.asks.list()).toEqual([])
    expect(fs.readdirSync(path.join(at.home, 'code/transfer'))).toEqual([])
    expect(server.errors).toEqual([])
  },
)

test('a file that is too large, or grows while it is read, is not taken; a pipe doesn’t hold Score up', async () => {
  const folder = path.join(dir, '.git/score-transfer')
  fs.mkdirSync(folder, { recursive: true })
  const target = path.join(dir, 'target')
  fs.writeFileSync(path.join(folder, 'x'), Buffer.alloc(3 * 1024 * 1024))
  expect(await refusal(takeOut(dir, 'x', target, 2 * 1024 * 1024))).toMatch(/too large/)
  expect(fs.existsSync(path.join(folder, 'x'))).toBe(false)
  fs.rmSync(target)
  execFileSync('/usr/bin/mkfifo', [path.join(folder, 'x')])
  expect(await refusal(takeOut(dir, 'x', target, 10))).toMatch(/changed on their way/)
  // The way there leads out of the folder.
  const other = path.join(dir, 'other')
  fs.mkdirSync(other)
  fs.writeFileSync(path.join(other, 'x'), 'secret')
  fs.rmSync(folder, { recursive: true })
  fs.symlinkSync(other, folder)
  expect(await refusal(takeOut(dir, 'x', target, 10))).toMatch(/changed on their way/)
  expect(fs.readFileSync(path.join(other, 'x'), 'utf8')).toBe('secret')
  expect(fs.existsSync(target)).toBe(false)
})

test('a pull takes in the commit Score fetched, whatever lies in the file by then', async () => {
  const at = world()
  const server = serve(at)
  await allow(server, await press(server, 'push', at))
  const theirs = elsewhere(at, 'theirs.txt', 'x\n')
  const wrong = at.run('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'Wrong').trim()
  at.run('update-ref', 'refs/score/out', wrong)
  const ask = await press(server, 'pull', at)
  const before = at.head()
  at.box.before = () => {
    for (const name of fs.readdirSync(folderOf(at))) {
      fs.rmSync(path.join(folderOf(at), name))
      at.run('bundle', 'create', '-q', path.join(folderOf(at), name), 'refs/score/out')
    }
  }
  const { state, text } = await allow(server, ask)
  expect([state, at.head()]).toEqual(['failed', before])
  expect(text).toMatch(/changed since you looked/)
  expect(fs.existsSync(folderOf(at))).toBe(false)
  expect((await allow(server, await press(server, 'pull', at))).state).toBe('ok')
  expect(at.head()).toBe(theirs)
  expect(server.errors).toEqual([])
})

test('a clean copy that is broken, locked or of another kind of ids is made anew or freed', async () => {
  const at = world()
  const server = serve(at)
  await press(server, 'push', at)
  const copy = path.join(at.home, 'code', `${at.folder.key}.git`)
  fs.writeFileSync(path.join(copy, 'packed-refs.lock'), '')
  const lock = path.join(copy, 'refs/score/kept', `${at.head()}.lock`)
  fs.writeFileSync(lock, '')
  expect((await press(server, 'push', at)).state).toBe('open')
  fs.rmSync(path.join(copy, 'HEAD'))
  const ask = await press(server, 'push', at)
  // It was made anew between the question and the answer.
  fs.rmSync(copy, { recursive: true })
  expect((await allow(server, ask)).text).toMatch(/Press it again/)
  expect(at.arrived()).toBeNull()

  fs.rmSync(path.join(at.at.own, '.git'), { recursive: true })
  gitIn(at.at.own, ['init', '-q', '-b', 'main', '--object-format=sha256'])
  at.run('remote', 'add', 'origin', at.bare)
  at.commit('a.txt', 'a\n')
  fs.rmSync(at.bare, { recursive: true })
  gitIn(at.at.home, ['init', '-q', '--bare', '--object-format=sha256', at.bare])
  expect((await allow(server, await press(server, 'push', at))).state).toBe('ok')
  expect(at.arrived()).toMatch(/^[0-9a-f]{64}$/)
  expect(server.errors).toEqual([])
})
