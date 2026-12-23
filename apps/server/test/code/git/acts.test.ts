import fs from 'node:fs'
import path from 'node:path'
import { GitStateSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { dir } from '../../db-helpers.ts'
import { UNDO_MS } from '../../../src/code/git/undo-store.ts'
import { AUTHOR, kinds, refusal, seen, staged, work } from './helpers.ts'

test('the state: branches, changes of every kind, history and address', async () => {
  const at = work(dir)
  at.run('branch', 'feed')
  at.run('config', 'remote.origin.url', 'https://me:secret@git.example/team/app')
  at.put('src/new.ts', 'x')
  at.put('photo.png', Buffer.from([1, 0, 2]))
  at.run('mv', 'a.txt', 'moved.txt')
  at.put('b.txt', 'b2\n')
  const state = GitStateSchema.parse(await at.state())
  expect(kinds(state)).toEqual({
    ...{ 'moved.txt': 'renamed staged', 'b.txt': 'changed unstaged' },
    ...{ 'src/new.ts': 'added unstaged', 'photo.png': 'added unstaged' },
  })
  expect(state).toMatchObject({
    ...{ branch: 'main', branches: ['feed', 'main'], ahead: 0, behind: 0, notShown: 0 },
    ...{ hooks: false, remote: { name: 'origin', address: 'https://git.example/team/app' } },
  })
  expect(state.log).toEqual([
    { id: state.head, subject: 'First', author: 'builder', at: expect.any(String) },
  ])
  const change = (name: string) => state.changes.find((one) => one.path === name)
  expect(change('photo.png')).toMatchObject({ binary: true, submodule: false })
  expect(change('moved.txt')).toMatchObject({ from: 'a.txt' })
  // Reading changes nothing, so what was seen stays true.
  expect(await at.state()).toEqual(state)
  at.run('checkout', '-q', '--detach')
  expect((await at.state()).branch).toBe(null)
})

test('whether the remote has this branch, as far as the folder knows; a similar name doesn’t count', async () => {
  const at = work(dir)
  at.run('config', 'remote.origin.url', 'https://git.example/team/app')
  at.run('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*')
  const seenThere = async () => (await at.state()).atRemote
  expect(await seenThere()).toBe(false)
  at.run('update-ref', 'refs/remotes/origin/feed/main', 'HEAD')
  expect(await seenThere()).toBe(false)
  // Pushed in a terminal, without following it.
  at.run('update-ref', 'refs/remotes/origin/main', 'HEAD')
  expect(await seenThere()).toBe(true)
  at.run('checkout', '-q', '-b', 'größe.1/x')
  expect(await seenThere()).toBe(false)
  at.run('update-ref', 'refs/remotes/origin/größe.1/x', 'HEAD')
  expect(await seenThere()).toBe(true)
  // It follows another branch, and a push goes to its own (RT.U4-11).
  at.run('checkout', '-q', '-b', 'other', '--track', 'origin/main')
  expect(await seenThere()).toBe(false)
  at.run('checkout', '-q', '--detach')
  expect(await seenThere()).toBe(false)
})

test('hooks are shown: those of the folder and those a setting names, not the samples', async () => {
  const at = work(dir)
  expect((await at.state()).hooks).toBe(false)
  at.run('config', 'core.hooksPath', '.husky')
  expect((await at.state()).hooks).toBe(true)
  at.run('config', '--unset', 'core.hooksPath')
  at.put('.git/hooks/pre-commit', '#!/bin/sh')
  expect((await at.state()).hooks).toBe(true)
})

test('stage, unstage and commit, from the first commit on', async () => {
  const at = work(dir, { empty: true })
  at.put('one.txt', '1')
  at.put('two.txt', '2')
  let state = await at.state()
  expect(state).toMatchObject({ branch: 'main', branches: [], head: null, log: [] })
  state = await at.git.stage(at.folder, seen(state, 'one.txt', 'two.txt'))
  state = await at.git.unstage(at.folder, seen(state, 'two.txt'))
  expect(kinds(state)).toEqual({ 'one.txt': 'added staged', 'two.txt': 'added unstaged' })
  const message = '\n# Not a comment\r\n\r\nWhy: “it” --amend  \n\n'
  // The folder's own idea of who this is doesn't count.
  at.run('config', 'author.name', 'Somebody Else')
  const first = await at.git.commit(at.folder, { ...staged(state), message }, AUTHOR)
  expect(first.git).toMatchObject({ head: first.id, branches: ['main'] })
  expect(at.run('log', '-1', '--format=%an <%ae> %cn')).toBe(
    'Example Person <person@example.com> Example Person\n',
  )
  const raw = Buffer.from(at.run('cat-file', 'commit', 'HEAD'), 'latin1').toString()
  expect(raw.split('\n\n').slice(1).join('\n\n')).toBe('# Not a comment\n\nWhy: “it” --amend\n')
  // A renamed file: both names go together, there and back.
  at.run('mv', 'one.txt', 'uno.txt')
  state = await at.state()
  expect(kinds(state)['uno.txt']).toBe('renamed staged')
  state = await at.git.unstage(at.folder, seen(state, 'uno.txt'))
  expect(kinds(state)).toMatchObject({ 'one.txt': 'removed unstaged', 'uno.txt': 'added unstaged' })
  state = await at.git.stage(at.folder, seen(state, 'one.txt', 'uno.txt'))
  const second = await at.git.commit(at.folder, { ...staged(state), message: 'Uno' }, AUTHOR)
  expect(second.git.log.map(({ subject }) => subject)).toEqual(['Uno', '# Not a comment'])
  expect(kinds(second.git)).toEqual({ 'two.txt': 'added unstaged' })
  expect(at.told).toHaveLength(6)
})

test('whatever was changed since: 409, and nothing is done', async () => {
  const at = work(dir)
  at.put('a.txt', 'mine\n')
  const old = await at.state()
  const files = seen(old, 'a.txt')
  at.put('a.txt', 'more\n')
  const index = () => at.run('ls-files', '-s')
  const before = index()
  const { stage, unstage, discard } = at.git
  for (const act of [stage, unstage, discard])
    expect(await refusal(act(at.folder, files))).toMatch(
      /^409 conflict: Something here was changed/,
    )
  expect([index(), at.text('a.txt')]).toEqual([before, 'more\n'])
  expect(fs.existsSync(path.join(at.home, 'code'))).toBe(false)

  // A commit wants all that is staged, as it was seen; what an agent writes beside it doesn't matter.
  let state = await at.git.stage(at.folder, seen(await at.state(), 'a.txt'))
  const wanted = { ...staged(state), message: 'Mine' }
  at.put('b.txt', 'theirs\n')
  at.run('add', 'b.txt')
  expect(await refusal(at.git.commit(at.folder, wanted, AUTHOR))).toMatch(/^409/)
  at.run('reset', '-q', 'b.txt')
  at.put('a.txt', 'later\n')
  const done = await at.git.commit(at.folder, wanted, AUTHOR)
  expect(at.run('show', 'HEAD:a.txt')).toBe('more\n')
  expect(kinds(done.git)).toEqual({ 'a.txt': 'changed unstaged', 'b.txt': 'changed unstaged' })
  // Another branch at the same commit, or a new commit.
  state = await at.git.stage(at.folder, seen(done.git, 'a.txt'))
  const again = { ...staged(state), message: 'Later' }
  at.run('switch', '-qc', 'elsewhere')
  expect(await refusal(at.git.commit(at.folder, again, AUTHOR))).toMatch(/^409/)
  at.run('switch', '-q', 'main')
  at.run('commit', '-q', '--allow-empty', '--only', '-m', 'Theirs')
  expect(await refusal(at.git.commit(at.folder, again, AUTHOR))).toMatch(/^409/)
})

test('discard and undo: each kind of change comes back as it was, for 7 days', async () => {
  const at = work(dir)
  at.put('run.sh', '#!/bin/sh\n')
  at.run('add', 'run.sh')
  at.run('commit', '-qm', 'Run')
  at.run('mv', 'b.txt', 'sub.txt')
  at.put('a.txt', 'staged\n')
  at.run('add', 'a.txt')
  at.put('a.txt', 'and changed\n')
  at.put('new/deep/file', Buffer.from([0, 255, 10]))
  fs.symlinkSync('a.txt', path.join(at.root, 'link'))
  fs.chmodSync(path.join(at.root, 'run.sh'), 0o755)
  at.put('told', 'x')
  at.run('add', '-N', 'told')
  const before = await at.state()
  const paths = before.changes.map((change) => change.path)
  expect(paths.sort()).toEqual(['a.txt', 'link', 'new/deep/file', 'run.sh', 'sub.txt', 'told'])
  const { git, undo } = await at.git.discard(at.folder, seen(before, ...paths))
  expect(git.changes).toEqual([])
  expect([at.text('a.txt'), at.text('b.txt'), at.text('sub.txt')]).toEqual(['a\n', 'b\n', null])
  expect(at.text('new/deep/file')).toBe(null)
  expect(Date.parse(undo.until) - at.clock.now).toBe(UNDO_MS)
  // Only its owner opens it.
  const kept = path.join(at.home, 'code/undo', at.folder.key, undo.id)
  expect(fs.statSync(kept).mode & 0o777).toBe(0o600)

  // Changed since: nothing comes back over it.
  at.put('a.txt', 'agent\n')
  expect(await refusal(at.git.undo(at.folder, undo.id))).toMatch(/^409/)
  expect([at.text('a.txt'), at.text('sub.txt')]).toEqual(['agent\n', null])
  at.put('a.txt', 'a\n')
  // Not even the blobs of the index have to be there any more.
  at.run('prune', '--expire=now')
  const back = await at.git.undo(at.folder, undo.id)
  expect(kinds(back)).toEqual({ ...kinds(before), told: 'added unstaged' })
  expect(at.run('show', ':a.txt')).toBe('staged\n')
  expect(at.text('a.txt')).toBe('and changed\n')
  expect(fs.readFileSync(path.join(at.root, 'new/deep/file'))).toEqual(Buffer.from([0, 255, 10]))
  expect(fs.readlinkSync(path.join(at.root, 'link'))).toBe('a.txt')
  // Twice is once, and another folder has no part in it.
  expect(kinds(await at.git.undo(at.folder, undo.id))).toEqual(kinds(back))
  const other = { ...at.folder, key: 'e'.repeat(64) }
  expect(await refusal(at.git.undo(other, undo.id))).toMatch(/^404/)
  expect(await refusal(at.git.undo(at.folder, '../../x'))).toMatch(/^404/)
  at.clock.now += UNDO_MS
  expect(await refusal(at.git.undo(at.folder, undo.id))).toMatch(/^404/)
  await at.git.discard(at.folder, seen(back, 'link'))
  expect(fs.existsSync(kept)).toBe(false)
})

test('discard that is stopped on the way still gives the way back', async () => {
  const at = work(dir)
  at.put('a.txt', 'mine\n')
  const files = seen(await at.state(), 'a.txt')
  const nothing = Buffer.alloc(0)
  const run = at.box.run
  let starts = 0
  at.box.run = async (request) => {
    const end = await run(request)
    starts += 1
    return starts === 2 ? { kind: 'timeout', out: nothing, err: nothing, cut: true } : end
  }
  const { undo, git } = await at.git.discard(at.folder, files)
  expect(git.changes).toEqual([])
  await at.git.undo(at.folder, undo.id)
  expect(at.text('a.txt')).toBe('mine\n')
})

test('switch: never over a change or an ignored file, and only by the name of a branch', async () => {
  const at = work(dir)
  at.run('switch', '-qc', 'other')
  at.put('.gitignore', 'mine\n')
  at.put('a.txt', 'other\n')
  at.run('add', '.')
  at.put('mine', 'tracked\n')
  at.run('add', '-f', 'mine')
  at.run('commit', '-qm', 'Other')
  at.run('switch', '-q', 'main')
  const { head } = await at.state()
  const to = (branch: string, create = false) =>
    refusal(at.git.switch(at.folder, { head, branch, create }))
  at.put('.git/info/exclude', 'mine\n')
  at.put('mine', 'not committed\n')
  expect(await to('other')).toMatch(/^409 conflict: Switching would overwrite/)
  expect(at.text('mine')).toBe('not committed\n')
  fs.rmSync(path.join(at.root, 'mine'))
  at.put('a.txt', 'changed\n')
  expect(await to('other')).toMatch(/^409 conflict: Switching would overwrite/)
  expect(await to('new', true)).toBe('done')
  expect(await at.state()).toMatchObject({ branch: 'new', head })
  expect(await to('new', true)).toMatch(/^409 conflict: There is a branch/)
  expect(await to('nothing')).toMatch(/^409 conflict: There is no branch/)
  expect(await to(head!)).toMatch(/^409|^502/)
  expect((await at.state()).branch).toBe('new')
  const starts = at.box.requests.length
  for (const name of ['--force', '-', '@{-1}', 'a..b', 'x.lock'])
    expect(await to(name)).toMatch(/^400/)
  expect(at.box.requests).toHaveLength(starts)
  at.run('restore', 'a.txt')
  expect(await to('other')).toBe('done')
  expect(await to('main')).toMatch(/^409 conflict: Something here was changed/)
})

test('a lock in the way: one more try after a second, and the lock stays', async () => {
  const at = work(dir)
  at.put('a.txt', 'mine\n')
  const files = seen(await at.state(), 'a.txt')
  const lock = path.join(at.root, '.git/index.lock')
  fs.writeFileSync(lock, '')
  expect(await refusal(at.git.stage(at.folder, files))).toBe(
    '409 conflict: Git is busy in this folder. Try again in a moment.',
  )
  expect([at.slept, fs.existsSync(lock)]).toEqual([[1000], true])
  // Reading needs no lock; and a discard touches nothing before it has it.
  expect(kinds(await at.state())).toEqual({ 'a.txt': 'changed unstaged' })
  fs.rmSync(lock)
  at.run('add', 'a.txt')
  const state = await at.state()
  fs.writeFileSync(lock, '')
  expect(await refusal(at.git.discard(at.folder, seen(state, 'a.txt')))).toMatch(/^409.*busy/)
  expect(at.text('a.txt')).toBe('mine\n')
  // Gone in time.
  let starts = 0
  const run = at.box.run
  at.box.run = (request) => {
    if ((starts += 1) === 2) fs.rmSync(lock)
    return run(request)
  }
  expect(kinds(await at.git.unstage(at.folder, seen(state, 'a.txt')))).toEqual({
    'a.txt': 'changed unstaged',
  })
})

test('a merge that isn’t finished, and a file with two versions, are left alone', async () => {
  const at = work(dir)
  at.run('switch', '-qc', 'other')
  at.put('a.txt', 'other\n')
  at.run('commit', '-qam', 'Other')
  at.run('switch', '-q', 'main')
  at.put('a.txt', 'main\n')
  at.run('commit', '-qam', 'Main')
  expect(() => at.run('merge', 'other')).toThrow()
  const state = await at.state()
  expect(kinds(state)).toEqual({ 'a.txt': 'conflict unstaged' })
  const files = seen(state, 'a.txt')
  for (const act of [at.git.stage, at.git.unstage, at.git.discard])
    expect(await refusal(act(at.folder, files))).toMatch(/^409 conflict: This file has a conflict/)
  const { head } = state
  expect(await refusal(at.git.switch(at.folder, { head, branch: 'x', create: true }))).toMatch(
    /^409 conflict: A merge/,
  )
  expect(await refusal(at.git.commit(at.folder, { ...files, message: 'x' }, AUTHOR))).toMatch(
    /^409/,
  )
})

test('the box doesn’t start, takes too long, or says nonsense: a sentence, and no state', async () => {
  const at = work(dir)
  const nothing = Buffer.alloc(0)
  const exited = (out: string) =>
    ({ kind: 'exited', code: 0, out: Buffer.from(out), err: nothing, cut: false }) as const
  at.box.instead.push({ kind: 'unavailable' })
  expect(await refusal(at.state())).toBe(
    '409 conflict: The Docker sandbox didn’t start, so nothing was done. Try again.',
  )
  at.box.instead.push({ kind: 'timeout', out: nothing, err: nothing, cut: true })
  expect(await refusal(at.state())).toBe('502 git_failed: Git took too long and was stopped.')
  for (const out of ['', 'made up\n{}', `${'0'.repeat(32)}\n`]) {
    at.box.instead.push(exited(out))
    expect(await refusal(at.state())).toBe('502 git_failed: Git couldn’t do this.')
  }
  at.put('a.txt', 'x')
  const files = seen(await at.state(), 'a.txt')
  at.box.instead.push(exited('made up'))
  expect(await refusal(at.git.stage(at.folder, files))).toMatch(/^502 git_unclear: .*Look again\.$/)
  // What was asked for while another one waits gets that one's answer.
  const starts = at.box.requests.length
  await Promise.all([at.state(), at.state(), at.state(), at.state()])
  expect(at.box.requests.length - starts).toBeLessThanOrEqual(2)
  for (const { place, for: owner, timeoutMs } of at.box.requests) {
    expect(place).toEqual({ sandbox: 'docker', network: false, folder: at.root })
    expect([owner, timeoutMs]).toEqual([{ codeCommandId: 'c1' }, 30_000])
  }
})

test('more changes than are shown: the first 5,000, the others counted, and no commit of what nobody saw', async () => {
  const at = work(dir)
  const time = async () => {
    const from = performance.now()
    const state = await at.state()
    return { state, ms: Math.round(performance.now() - from) }
  }
  const few = await time()
  for (let n = 0; n < 5100; n += 1) at.put(`many/${n}.txt`, String(n))
  const { state, ms } = await time()
  console.info(`GitState without the box: ${few.ms} ms, with 5,100 new files ${ms} ms`)
  expect([state.changes.length, state.notShown]).toEqual([5000, 100])
  at.run('add', '.')
  const all = { ...staged(await at.state()), message: 'All' }
  expect(await refusal(at.git.commit(at.folder, all, AUTHOR))).toMatch(
    /^409 conflict: More than 5,000 files are staged.*Untick All until Commit works/,
  )
  const from = performance.now()
  const next = await at.git.unstage(at.folder, { head: all.head, files: all.files })
  console.info(`unstage of 5,000 files: ${Math.round(performance.now() - from)} ms`)
  // U4-11j: the staged ones stand first, so that what the sentence says works.
  const rest = staged(next)
  expect(rest.files).toHaveLength(100)
  const first = await at.git.commit(at.folder, { ...rest, message: 'Rest' }, AUTHOR)
  const shown = seen(first.git, ...first.git.changes.map(({ path: name }) => name))
  const last = { ...staged(await at.git.stage(at.folder, shown)), message: 'All' }
  const { git } = await at.git.commit(at.folder, last, AUTHOR)
  expect([git.changes, git.notShown]).toEqual([[], 0])
})

test('U4-11j: in a list that is cut the staged files stand first, wherever their names do', async () => {
  const at = work(dir)
  for (let n = 0; n < 5001; n += 1) at.put(`many/${n}.txt`, 'old')
  at.run('add', '.')
  at.run('commit', '-q', '-m', 'Many')
  for (let n = 0; n < 5001; n += 1) at.put(`many/${n}.txt`, 'newer')
  at.put('zz.txt', 'mine')
  at.run('add', 'zz.txt')
  const state = await at.state()
  expect([state.changes[0]!.path, state.changes.length, state.notShown]).toEqual([
    'zz.txt',
    5000,
    2,
  ])
  const done = await at.git.commit(at.folder, { ...staged(state), message: 'Mine' }, AUTHOR)
  expect(done.git.changes.some(({ path: name }) => name === 'zz.txt')).toBe(false)
})

test('U4-4c: what an agent writes between two commands of a discard or an undo stays', async () => {
  const at = work(dir)
  at.put('a.txt', 'mine\n')
  const files = seen(await at.state(), 'a.txt')
  const bin = path.join(at.home, 'bin')
  fs.mkdirSync(bin, { recursive: true })
  /** The agent writes just before this command of Git. */
  const writesBefore = (command: string) => {
    const script = `#!/bin/sh
case "$*" in *${command}*) echo agent > '${at.root}/a.txt';; esac
exec /usr/bin/git "$@"
`
    fs.writeFileSync(path.join(bin, 'git'), script, { mode: 0o755 })
    at.box.bin = bin
  }
  // The file was taken away, and the old one isn't back yet.
  writesBefore('checkout-index')
  const { git, undo } = await at.git.discard(at.folder, files)
  expect(at.text('a.txt')).toBe('agent\n')
  expect(kinds(git)).toEqual({ 'a.txt': 'changed unstaged' })
  // It looked clean, and then no longer was.
  at.put('a.txt', 'a\n')
  writesBefore('ls-files')
  expect(await refusal(at.git.undo(at.folder, undo.id))).toMatch(/^409/)
  expect(at.text('a.txt')).toBe('agent\n')
  at.put('a.txt', 'a\n')
  at.box.bin = null
  await at.git.undo(at.folder, undo.id)
  expect(at.text('a.txt')).toBe('mine\n')
})
