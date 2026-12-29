import fs from 'node:fs'
import path from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { COPY_UNCLEAR, copyHold, heldCopies } from '../../../src/domain/copy-holds.ts'
import { insertRow } from '../../db-helpers.ts'
import { gitIn, refusal } from '../git/helpers.ts'
import { NOW } from '../helpers.ts'
import { elsewhere } from '../remote/helpers.ts'
import {
  CHAT,
  commitIn,
  copies,
  everything,
  inCopy,
  message,
  type Copies,
  failing,
} from './helpers.ts'

// What Git does in a copy when things are not as usual (decision 239).

afterEach(() => heldCopies.clear())
const notes = async (h: Copies) => (await h.copies.look(CHAT)).notes

test('a look tells what is in the history, what is behind the remote and what is kept elsewhere', async () => {
  const h = copies()
  const { at } = h
  expect(await notes(h)).toEqual([])
  at.run('push', '-q', '-u', 'origin', 'main')
  elsewhere(at, 'theirs.txt', 'x')
  at.run('fetch', '-q', 'origin')
  expect(await notes(h)).toEqual([expect.stringContaining('is 1 commit behind the remote')])
  at.run('pull', '-q')
  expect(await notes(h)).toEqual([])

  at.commit('old.env', 'once')
  at.put(':(top)*.env', 'once')
  at.run('add', '-f', '--', ':(literal):(top)*.env')
  at.run('commit', '-qm', 'Odd')
  at.run('rm', '-q', '--cached', 'old.env', ':(literal):(top)*.env')
  at.run('commit', '-qm', 'Not this')
  at.commit('sub/.gitattributes', '*.bin filter=lfs diff=lfs merge=lfs -text\n')
  expect(await notes(h)).toEqual([
    expect.stringContaining('Git LFS'),
    expect.stringContaining(
      '2 files that Git ignores now were committed once and are in it: :(top)*.env, old.env.',
    ),
  ])
  // It is so: the history comes along whole, and the file itself doesn't.
  const { root } = (await h.start()).copy
  expect(inCopy(root, 'log', '--all', '--name-only', '--format=')).toContain('old.env')
  expect(fs.existsSync(path.join(root, 'old.env'))).toBe(false)

  // Without the rules the rest is told all the same; without the files nothing is.
  at.box.bin = failing(h, 'check-ignore', 'exit 3')
  expect(await notes(h)).toEqual([
    expect.stringContaining('Git LFS'),
    expect.stringMatching(/couldn’t tell whether Git ignores \d+ files in it now/),
  ])
  at.box.bin = failing(h, 'ls-tree', 'exit 3')
  expect(await notes(h)).toEqual([expect.stringContaining('Score couldn’t check')])
})

test('a folder that is a link now hides nothing else that a look tells', async () => {
  const h = copies()
  const { at } = h
  at.run('push', '-q', '-u', 'origin', 'main')
  elsewhere(at, 'theirs.txt', 'x')
  at.run('fetch', '-q', 'origin')
  at.commit('shared/in/a.txt', 'x')
  at.commit('old.env', 'once')
  at.run('rm', '-q', '-r', 'shared', 'old.env')
  fs.mkdirSync(path.join(at.at.own, 'real/in'), { recursive: true })
  fs.symlinkSync('real', path.join(at.at.own, 'shared'))
  at.run('add', 'shared')
  at.run('commit', '-qm', 'A link')
  expect(await notes(h)).toEqual([
    expect.stringContaining('is 1 commit behind the remote'),
    expect.stringContaining(
      'One file that Git ignores now was committed once and is in it: old.env.',
    ),
    expect.stringContaining('couldn’t tell whether Git ignores 1 file in it now'),
  ])
})

test('a main branch that was written anew in the project doesn’t stop the next job', async () => {
  const h = copies()
  h.at.commit('b.txt', 'b\n')
  const { root } = (await h.start('one')).copy
  h.at.run('commit', '-q', '--amend', '-m', 'Better')
  await h.start('two')
  expect(inCopy(root, 'rev-parse', 'main').trim()).toBe(h.at.head())
  // Commits of the agent there still do.
  inCopy(root, 'switch', '-q', 'main')
  commitIn(root, 'mine.txt', 'x')
  h.at.run('commit', '-q', '--amend', '-m', 'Best')
  expect(await refusal(h.start('three'))).toMatch(/has commits that the project/)
})

test('a worktree beside the copy counts as work, for nobody can look into it', async () => {
  const h = copies()
  const { copy } = await h.start()
  const side = path.join(h.at.at.home, 'side')
  inCopy(copy.root, 'worktree', 'add', '-q', '--detach', side)
  commitIn(side, 'work.txt', 'work')
  expect(await refusal(h.copies.remove(copy.id))).toMatch(
    /has 1 worktree that Score can’t look into/,
  )
  inCopy(copy.root, 'worktree', 'remove', '--force', side)
  await h.copies.remove(copy.id)
})

test('with more names than are compared, it isn’t said that all is merged', async () => {
  const h = copies()
  const { at } = h
  const commit = (n: number) =>
    `commit refs/heads/main\nmark :${n}\ncommitter b <b@example.com> ${n} +0000\ndata 1\nx\n${n === 1 ? `from ${at.head()}\n` : ''}\n`
  gitIn(
    at.at.own,
    ['fast-import', '--quiet'],
    Array.from({ length: 1001 }, (_, n) => commit(n + 1)).join(''),
  )
  const { copy } = await h.start()
  const ids = inCopy(copy.root, 'rev-list', 'main').trim().split('\n')
  const refs = (some: string[]) =>
    gitIn(
      copy.root,
      ['update-ref', '--stdin'],
      some.map((id, n) => `update refs/tags/t${n} ${id}\n`).join(''),
    )
  refs(ids.slice(0, 1001))
  expect(await refusal(h.copies.remove(copy.id))).toMatch(/isn’t merged/)
  inCopy(copy.root, 'tag', '-d', 't1000')
  // One that the project has as well, but not on its main branch, is still work.
  at.run('switch', '-q', '-c', 'side')
  at.commit('side.txt', 'x')
  at.run('switch', '-q', 'main')
  inCopy(copy.root, 'fetch', '-q', at.at.own, 'side:refs/tags/side')
  inCopy(copy.root, 'tag', '-d', 't999')
  expect(await refusal(h.copies.remove(copy.id))).toMatch(/isn’t merged/)
  inCopy(copy.root, 'tag', '-d', 'side')
  // However many names there are, Git is asked a few times and not once for each (NEW LW-s-26).
  const bin = path.join(at.at.home, 'bin-counted')
  fs.mkdirSync(bin)
  fs.writeFileSync(
    path.join(bin, 'git'),
    `#!/bin/sh\necho >> ${bin}/asked\nexec /usr/bin/git "$@"\n`,
    { mode: 0o755 },
  )
  at.box.bin = bin
  await h.copies.remove(copy.id)
  const asked = fs.readFileSync(path.join(bin, 'asked'), 'utf8').length
  expect(asked).toBeGreaterThan(0)
  expect(asked).toBeLessThan(30)
})
/** What Git leaves when it is stopped in the middle: one file changed, one half made in a new folder, one gone. */
const HALF = 'echo half > a.txt; mkdir -p new/in; echo ha > new/in/b.txt; rm gone.txt; exit 143'
/** A copy with files that Git ignores, one of them in a folder that the next job brings. */
async function begun() {
  const h = copies()
  h.at.commit('gone.txt', 'gone')
  const { root } = (await h.start('one')).copy
  fs.mkdirSync(path.join(root, 'new'))
  fs.writeFileSync(path.join(root, 'new/mine.env'), 'mine')
  h.at.run('rm', '-q', 'gone.txt')
  h.at.commit('new/in/b.txt', 'b\n')
  h.at.commit('a.txt', 'newer\n')
  message(h.at, 'm')
  const { sqlite } = h.at.at.db
  const files = () => everything(root, [path.join(root, '.git')])
  /** Whether a turn may begin now. */
  const hold = () => {
    insertRow(sqlite, 'message_runs', {
      ...{
        message_id: 'reply:t',
        turn_id: 't',
        parent_message_id: 'm',
        chain_id: 'm',
        job_id: 'job',
      },
      ...{ room_id: 'room', agent_id: 'builder', state: 'pending', hop: 0, input: 'x' },
      ...{ agents: '[]', created_at: NOW },
    })
    const found = copyHold(sqlite, 't')
    sqlite.exec('DELETE FROM message_runs')
    return found
  }
  return { h, root, files, hold, before: files() }
}
const branchOf = (root: string) => inCopy(root, 'branch', '--show-current').trim()

test.each(['one', 'main'])(
  'a switch that is stopped in the middle is taken back to the file: from %s',
  async (from) => {
    const { h, root, files, hold, before } = await begun()
    inCopy(root, 'switch', '-q', from)
    const main = inCopy(root, 'rev-parse', 'main')
    h.at.box.bin = failing(h, 'switch', HALF)
    expect(await refusal(h.start('two'))).toMatch(/502/)
    expect(files()).toEqual(before)
    expect([branchOf(root), inCopy(root, 'rev-parse', 'main')]).toEqual([from, main])
    expect(hold()).toBeNull()
    expect((await h.start('two')).copy).toMatchObject({ branch: 'two', jobs: 2 })
    expect(fs.readFileSync(path.join(root, 'new/mine.env'), 'utf8')).toBe('mine')
    expect(inCopy(root, 'status', '--porcelain')).toBe('')
    expect(h.errors).toEqual([])
  },
)

test('where it can’t be taken back at once, no turn begins until it is: by a later job, or by the next server', async () => {
  const { h, root, files, hold, before } = await begun()
  const real = h.at.box.run
  const cut = async () => {
    fs.rmSync(path.join(h.at.at.home, 'bin-switch'), { recursive: true, force: true })
    h.at.box.bin = failing(h, 'switch', HALF)
    const off = { kind: 'unavailable', why: 'off' } as unknown as Awaited<ReturnType<typeof real>>
    h.at.box.run = (request) =>
      String((request.program as { stdin: Buffer }).stdin).includes('"act":"putBack"')
        ? Promise.resolve(off)
        : real(request)
    expect(await refusal(h.start('two'))).toMatch(/502/)
    expect(files()).not.toEqual(before)
    expect(hold()).toEqual({ refused: COPY_UNCLEAR })
  }
  await cut()
  const still = h.server()
  await still.ready
  expect(hold()).toEqual({ refused: COPY_UNCLEAR })
  h.at.box.run = real
  const next = h.server()
  // Held from the first moment on.
  expect(hold()).toEqual({ wait: true })
  await next.ready
  expect(hold()).toBeNull()
  expect(files()).toEqual(before)
  await cut()
  h.at.box.run = real
  expect((await h.start('two')).copy.branch).toBe('two')
  expect(inCopy(root, 'status', '--porcelain')).toBe('')
})

test('a lock that a Git of before left goes, and one that may still be in use stays', async () => {
  const { h, root, files, hold, before } = await begun()
  const lock = path.join(root, '.git/index.lock')
  h.at.box.bin = failing(h, 'switch', `touch .git/index.lock; ${HALF}`)
  expect(await refusal(h.start('two'))).toMatch(/502/)
  expect([fs.existsSync(lock), hold()]).toEqual([true, { refused: COPY_UNCLEAR }])
  expect(files()).not.toEqual(before)
  const hourAgo = Date.now() / 1000 - 3600
  fs.utimesSync(lock, hourAgo, hourAgo)
  await h.server().ready
  expect([fs.existsSync(lock), hold()]).toEqual([false, null])
  expect(files()).toEqual(before)
})

test.each(['the place', 'the copy alone'])(
  'while %s is away, a job that was cut off isn’t taken for one that is in order',
  async (what) => {
    const { h, root, hold, before, files } = await begun()
    h.at.box.bin = failing(h, 'switch', `touch .git/index.lock; ${HALF}`)
    expect(await refusal(h.start('two'))).toMatch(/502/)
    fs.unlinkSync(path.join(root, '.git/index.lock'))
    const away = what === 'the place' ? h.place : root
    const aside = path.join(h.base, 'aside')
    fs.renameSync(away, aside)
    await h.server().ready
    expect(await refusal(h.start('two'))).toMatch(/isn’t there right now/)
    expect(hold()).toEqual({ refused: COPY_UNCLEAR })
    fs.renameSync(aside, away)
    await h.server().ready
    expect(hold()).toBeNull()
    expect(files()).toEqual(before)
  },
)

test('a switch that came to its end, and nothing after it, is finished', async () => {
  const { h, root } = await begun()
  inCopy(root, 'switch', '-q', 'main')
  h.at.box.bin = failing(h, 'switch', '/usr/bin/git "$@"; exit 1')
  expect((await h.start('two')).copy.branch).toBe('two')
  expect(inCopy(root, 'rev-parse', 'main').trim()).toBe(h.at.head())
  expect(fs.existsSync(path.join(root, '.git/score-switching'))).toBe(false)
})
