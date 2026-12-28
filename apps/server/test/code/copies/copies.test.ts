import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { realDisk } from '../../../src/runtimes/score/sandbox/disk-guard.ts'
import { turnFolder } from '../../../src/domain/turn-folder.ts'
import { insertRow } from '../../db-helpers.ts'
import { gitIn, refusal } from '../git/helpers.ts'
import { NOW, storeProject } from '../helpers.ts'
import { CHAT, commitIn, copies, everything, IGNORED, inCopy, message, SECRET } from './helpers.ts'

// A copy of a project for long work (decision 239), step by step.

const read = (...parts: string[]) => fs.readFileSync(path.join(...parts), 'utf8')

test('a copy has the main branch as it was committed, on a branch of its own, and needs the project no more', async () => {
  const h = copies()
  const { at } = h
  at.put('a.txt', 'changed and not committed\n')
  at.put('new.txt', 'new\n')
  const before = everything(at.at.own)
  const { copy, note } = await h.start('orders')
  expect(note).toBe(
    '2 files in the project aren’t committed, so the copy doesn’t have those changes. In the project they stay as they are.',
  )
  expect(everything(at.at.own)).toEqual(before)
  expect(copy).toMatchObject({ state: 'ready', main: 'main', branch: 'orders', jobs: 1 })
  expect(copy).toMatchObject({ base: at.head(), source: at.at.own, chatIsThere: true })
  expect(copy.size).toBeGreaterThan(0)
  const { root } = copy
  expect(path.dirname(root)).toBe(h.place)
  expect(read(root, 'a.txt')).toBe('a\n')
  expect(fs.readdirSync(root).sort()).toEqual(['.git', '.gitignore', 'a.txt'])
  expect(inCopy(root, 'branch', '--show-current').trim()).toBe('orders')
  expect(inCopy(root, 'rev-parse', 'main').trim()).toBe(at.head())
  // Not a linked worktree, and no file of it is one of the project's.
  expect(fs.statSync(path.join(root, '.git')).isDirectory()).toBe(true)
  expect(fs.existsSync(path.join(root, '.git/objects/info/alternates'))).toBe(false)
  const inodes = (folder: string) =>
    fs
      .readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .map((name) => fs.statSync(path.join(folder, name)).ino)
  const own = new Set(inodes(at.at.own))
  expect(inodes(root).some((one) => own.has(one))).toBe(false)
  fs.rmSync(at.at.own, { recursive: true })
  inCopy(root, 'fsck', '--full', '--strict')
  expect(inCopy(root, 'log', '--format=%s').trim().split('\n')).toEqual(['Ignore', 'First'])
  expect(h.errors).toEqual([])
})

test('remotes are known without their passwords, and a push from the copy goes nowhere', async () => {
  const h = copies()
  h.at.run('remote', 'add', 'web', 'https://me:pass-word@example.com/a.git')
  h.at.run('remote', 'add', 'ssh', 'ssh://git@example.com/a.git')
  const { root } = (await h.start()).copy
  const said = (name: string) => inCopy(root, 'config', '--local', name).trim()
  expect(said('remote.origin.url')).toBe(h.at.bare)
  expect(said('remote.web.url')).toBe('https://example.com/a.git')
  expect(said('remote.ssh.url')).toBe('ssh://git@example.com/a.git')
  for (const name of ['origin', 'web', 'ssh'])
    expect(said(`remote.${name}.pushurl`)).toBe('/dev/null')
  expect(read(root, '.git/config')).not.toContain('pass-word')
  commitIn(root, 'b.txt', 'b\n')
  for (const args of [['push'], ['push', 'origin', 'HEAD:main'], ['push', '--all', 'origin']])
    expect(() => inCopy(root, ...args)).toThrow()
  expect(h.at.arrived()).toBeNull()
})

test('checks and settings of the project’s Git don’t come along; what Git knows does', async () => {
  const h = copies()
  const { at } = h
  const ran = path.join(at.at.home, 'ran')
  const program = `#!/bin/sh\necho x >> ${ran}\n`
  for (const name of ['post-checkout', 'reference-transaction', 'post-index-change']) {
    fs.mkdirSync(path.join(at.at.own, '.git/hooks'), { recursive: true })
    fs.writeFileSync(path.join(at.at.own, '.git/hooks', name), program, { mode: 0o755 })
  }
  at.put('.githooks/pre-commit', program)
  at.put('AGENTS.md', 'Rules\n')
  at.put('.gitattributes', '*.txt filter=x\n')
  at.run('add', '.')
  at.run('-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Rules')
  at.run('config', 'core.hooksPath', '.githooks')
  at.run('config', 'filter.x.smudge', `sh -c 'echo x >> ${ran}; cat'`)
  at.run('config', 'core.fsmonitor', `sh -c 'echo x >> ${ran}'`)
  fs.rmSync(ran, { force: true })
  const { copy } = await h.start()
  expect(fs.existsSync(ran)).toBe(false)
  expect(read(copy.root, '.githooks/pre-commit')).toBe(program)
  expect(read(copy.root, 'AGENTS.md')).toBe('Rules\n')
  expect(read(copy.root, '.git/config')).not.toMatch(/hookspath|filter|fsmonitor/i)
  expect(fs.existsSync(path.join(copy.root, '.git/hooks'))).toBe(false)
  expect(copy.leftOut).toEqual([
    { kind: 'checks', where: 'project', path: path.join(at.at.own, '.git/hooks') },
  ])
})

test('instructions and settings above the project, and those Git doesn’t know, are listed and not copied', async () => {
  const h = copies()
  const { at } = h
  // The project lies deeper than the copies, so the folder in between is above it alone.
  const deep = path.join(at.at.home, 'group/project')
  fs.mkdirSync(path.join(deep, '..', '.claude'), { recursive: true })
  gitIn(at.at.home, ['clone', '-q', at.at.own, deep])
  at.at.team.get('builder')!.cwd = deep
  const put = (name: string) => {
    fs.mkdirSync(path.dirname(path.join(at.at.home, name)), { recursive: true })
    fs.writeFileSync(path.join(at.at.home, name), 'x')
  }
  put('group/AGENTS.md')
  put('group/CLAUDE.md')
  put('group/.claude/rules/one.md')
  put('group/.claude/settings.json')
  put('AGENTS.md') // above the copies too
  // The main branch has one of its rules. Another isn't committed, and the local files never are.
  put('group/project/.claude/rules/ours.md')
  gitIn(deep, ['add', '-f', '.claude/rules/ours.md'])
  gitIn(deep, ['commit', '-qm', 'A rule'])
  put('group/project/.claude/rules/mine.md')
  put('group/project/.claude/settings.local.json')
  put('group/project/CLAUDE.local.md')
  const memory = `.claude/projects/${deep.replace(/[^a-zA-Z0-9]/g, '-')}/memory`
  put(`${memory}/MEMORY.md`)
  const item = (kind: string, where: string, name: string) => ({
    ...{ kind, where, path: path.join(at.at.home, name) },
  })
  const all = [
    item('instructions', 'above', 'group/AGENTS.md'),
    item('instructions', 'above', 'group/CLAUDE.md'),
    item('rules', 'above', 'group/.claude/rules'),
    item('settings', 'above', 'group/.claude/settings.json'),
    item('instructions', 'project', 'group/project/CLAUDE.local.md'),
    item('settings', 'project', 'group/project/.claude/settings.local.json'),
    item('rules', 'project', 'group/project/.claude/rules/mine.md'),
    item('memory', 'person', memory),
  ]
  // Before there is a copy, with it, and before its next job: the same.
  expect((await h.copies.look(CHAT)).leftOut).toEqual(all)
  const { copy } = await h.start()
  expect(copy.leftOut).toEqual(all)
  expect((await h.copies.look(CHAT)).leftOut).toEqual(all)
  for (const { path: file } of all.slice(4, 7))
    expect(fs.existsSync(path.join(copy.root, path.relative(deep, file)))).toBe(false)
  expect(fs.existsSync(path.join(copy.root, '.claude/rules/ours.md'))).toBe(true)
})

test('the next job goes on in the same folder from the newest main branch, and the old branch stays', async () => {
  const h = copies()
  const { at } = h
  const one = (await h.start()).copy
  commitIn(one.root, 'done.txt', 'done\n')
  fs.mkdirSync(path.join(one.root, 'node_modules'))
  fs.writeFileSync(path.join(one.root, 'node_modules/x'), 'installed')
  const same = (await h.start('same-main')).copy
  expect(same).toMatchObject({ id: one.id, root: one.root, jobs: 2, base: one.base })
  const newest = at.commit('later.txt', 'later\n')
  const before = everything(at.at.own)
  const next = (await h.start()).copy
  expect(everything(at.at.own)).toEqual(before)
  expect(next).toMatchObject({ id: one.id, root: one.root, jobs: 3, base: newest })
  expect(next.branch).toBe(`work-${one.id.slice(0, 8)}-3`)
  expect(read(one.root, 'later.txt')).toBe('later\n')
  expect(read(one.root, 'node_modules/x')).toBe('installed')
  expect(fs.existsSync(path.join(one.root, 'done.txt'))).toBe(false)
  expect(inCopy(one.root, 'show', `${one.branch}:done.txt`)).toBe('done\n')
  expect(inCopy(one.root, 'rev-parse', 'main').trim()).toBe(newest)
  expect(await h.copies.list()).toHaveLength(1)
})

test('the chat works in its copy, with the session it had, until the copy goes or the chat’s folder is another', async () => {
  const h = copies()
  const { db } = h.at.at
  message(h.at, 'm')
  const session = { room_id: 'room', agent_id: 'builder', session_id: 's' }
  insertRow(db.sqlite, 'job_sessions', { job_id: 'job', agent_id: 'builder', session_id: 's', created_at: NOW }) // prettier-ignore
  const works = () => turnFolder(db.sqlite, { ...CHAT, roomId: 'room', messageId: 'm' })
  expect(works()).toEqual({ path: null })
  const { copy } = await h.start()
  expect(works()).toEqual({ path: copy.root })
  await h.start()
  expect(works()).toEqual({ path: copy.root })
  expect(db.sqlite.prepare('SELECT session_id FROM job_sessions').all()).toEqual([
    { session_id: session.session_id },
  ])
  storeProject(db, 'other', h.at.at.outside, ['builder'])
  db.sqlite.prepare("UPDATE rooms SET workspace_id = 'other' WHERE id = 'room'").run()
  expect(works()).toEqual({ path: h.at.at.outside })
  db.sqlite.prepare("UPDATE rooms SET workspace_id = NULL WHERE id = 'room'").run()
  await h.copies.remove(copy.id)
  expect(works()).toEqual({ path: null })
})

test('a new job is refused with a reason, and nothing is changed by that', async () => {
  const h = copies()
  const { at } = h
  let seen = { main: 'main', head: at.head(), jobs: 0 }
  const start = (branch?: string) =>
    refusal(h.copies.startJob(CHAT, { seen, ...(branch && { branch }) }))
  h.busy(true)
  expect(await start()).toMatch(/409 conflict: The agent is still at work/)
  h.busy(false)
  expect(await start('main')).toMatch(/a branch with this name already/)
  expect(await start('-x')).toMatch(/doesn’t take this name/)
  expect(await refusal(h.copies.startJob({ ...CHAT, jobId: 'x' }, { seen }))).toMatch(/404/)
  expect(await refusal(h.copies.startJob({ ...CHAT, agentId: 'x' }, { seen }))).toMatch(
    /Only Claude/,
  )
  expect(fs.existsSync(h.place) ? fs.readdirSync(h.place) : []).toEqual([])
  const { root } = (await h.start('one')).copy
  const inIt = everything(root)
  seen = { ...seen, jobs: 1 }
  expect(await start('one')).toMatch(/a branch with this name already/)
  at.commit('b.txt', 'b\n')
  expect(await start('two')).toMatch(/has moved since you looked/)
  expect(everything(root)).toEqual(inIt)

  fs.writeFileSync(path.join(root, 'open.txt'), 'open')
  expect(await refusal(h.start('two'))).toMatch(/work in this copy that isn’t committed/)
  inCopy(root, 'checkout', '-q', 'main')
  commitIn(root, 'open.txt', 'open')
  expect(await refusal(h.start('two'))).toMatch(/main branch of this copy has commits/)
  inCopy(root, 'branch', 'kept')
  inCopy(root, 'reset', '-q', '--hard', 'HEAD~1')
  expect((await h.start('two')).copy.branch).toBe('two')
  // From the main branch itself its name moves after the files, so nothing looks changed.
  expect(inCopy(root, 'status', '--porcelain')).toBe('')
  expect(inCopy(root, 'rev-parse', 'main').trim()).toBe(at.head())

  at.at.team.get('builder')!.cwd = at.at.site
  gitIn(at.at.home, ['clone', '-q', at.at.own, at.at.site])
  expect(await refusal(h.start('three'))).toMatch(/made from another folder/)
  expect(h.errors).toEqual([])
})

test('a file Git ignores is never written over by the next job', async () => {
  const h = copies()
  const { root } = (await h.start('one')).copy
  fs.writeFileSync(path.join(root, 'mine.env'), 'mine')
  h.at.commit('mine.env', 'from the project')
  expect(await refusal(h.start('two'))).toMatch(/would overwrite/)
  expect(read(root, 'mine.env')).toBe('mine')
  expect((await h.copies.list())[0]).toMatchObject({ branch: 'one', jobs: 1 })
})

test('with too little space nothing is made', async () => {
  const h = copies({ disk: { ...realDisk, free: async () => 5 * 1024 ** 3 } })
  expect(await refusal(h.start())).toMatch(
    /too little space on the disk: 5 GB are free, and Score wants 5\.1 GB/,
  )
  expect([fs.readdirSync(h.place), await h.copies.list()]).toEqual([[], []])
})

test('no repository, a linked worktree and a project without a main branch are refused', async () => {
  const h = copies()
  const { at } = h
  const agent = at.at.team.get('builder')!
  agent.cwd = at.at.site
  expect(await refusal(h.start())).toMatch(/has no Git repository/)
  const linked = path.join(at.at.home, 'linked')
  at.run('worktree', 'add', '-q', linked)
  agent.cwd = linked
  expect(await refusal(h.start())).toMatch(/lies in another place/)
  agent.cwd = at.at.own
  at.run('branch', '-m', 'main', 'trunk')
  expect(await refusal(h.start())).toMatch(/no branch “main” or “master”/)
  at.at.docker.ready = false
  expect(await refusal(h.start())).toMatch(/Docker isn’t ready/)
})

test('a copy goes only when its work is merged, or when the person says so', async () => {
  const h = copies()
  const { at } = h
  const { copy } = await h.start('one')
  commitIn(copy.root, 'done.txt', 'done\n')
  fs.writeFileSync(path.join(copy.root, 'open.txt'), 'open')
  expect(await refusal(h.copies.remove(copy.id))).toBe(
    '409 unmerged_work: This copy still has 1 file that isn’t committed and 1 branch or stash that isn’t merged. It would be lost for good.',
  )
  inCopy(copy.root, 'add', '.')
  inCopy(copy.root, 'stash', '-q')
  at.run('pull', '-q', '--no-rebase', copy.root, 'one')
  // Merged, but for what was stashed.
  expect(await refusal(h.copies.remove(copy.id))).toMatch(/still has 1 branch or stash/)
  inCopy(copy.root, 'stash', 'drop', '-q')
  h.busy(true)
  expect(await refusal(h.copies.remove(copy.id))).toMatch(/still at work/)
  h.busy(false)
  const before = everything(at.at.own)
  await h.copies.remove(copy.id)
  expect(everything(at.at.own)).toEqual(before)
  expect([fs.readdirSync(h.place), await h.copies.list()]).toEqual([[], []])

  const other = (await h.start('two')).copy
  commitIn(other.root, 'lost.txt', 'lost')
  await h.copies.remove(other.id, { evenWork: true })
  expect(fs.readdirSync(h.place)).toEqual([])
  expect(await refusal(h.copies.remove(other.id))).toMatch(/404/)
})

test('a copy whose project is gone can’t be called merged; one whose chat was deleted is still listed', async () => {
  const h = copies()
  const { copy } = await h.start()
  h.at.at.db.sqlite.prepare("UPDATE jobs SET deleted_at = ? WHERE id = 'job'").run(NOW)
  expect((await h.copies.list())[0]).toMatchObject({ id: copy.id, chatIsThere: false })
  fs.rmSync(h.at.at.own, { recursive: true })
  expect(await refusal(h.copies.remove(copy.id))).toMatch(/409/)
  expect(fs.existsSync(copy.root)).toBe(true)
  await h.copies.remove(copy.id, { evenWork: true })
  expect(fs.existsSync(copy.root)).toBe(false)
})

test('packages are installed with the person’s command and no other, in the copy', async () => {
  const h = copies()
  const { copy } = await h.start()
  expect(await refusal(h.copies.install(copy.id))).toMatch(/Score doesn’t guess it/)
  expect(await refusal(h.copies.setInstall(CHAT, 'a && b'))).toMatch(/needs a shell/)
  const node = JSON.stringify(process.execPath)
  await h.copies.setInstall(
    CHAT,
    `${node} -e 'require("fs").writeFileSync("made.env", process.cwd())'`,
  )
  expect(await h.copies.install(copy.id)).toMatchObject({ state: 'passed', code: 0 })
  expect(read(copy.root, 'made.env')).toBe(copy.root)
  await h.copies.setInstall(CHAT, `${node} -e 'console.log("no such package"); process.exit(3)'`)
  await h.copies.install(copy.id)
  expect((await h.copies.list())[0]!.install).toEqual({
    ...{ state: 'failed', code: 3, output: 'no such package\n' },
  })
  await h.copies.setInstall(CHAT, 'no-such-program-here')
  expect(await h.copies.install(copy.id)).toMatchObject({ state: 'failed', code: null })
  await h.copies.setInstall(CHAT, null)
  expect((await h.copies.look(CHAT)).install).toBeNull()
})

test('while packages are installed nothing else happens to the copy, and a stop of Score ends it', async () => {
  const h = copies()
  const { copy } = await h.start()
  await h.copies.setInstall(
    CHAT,
    `${JSON.stringify(process.execPath)} -e 'setInterval(Object, 1e3)'`,
  )
  const over = h.copies.install(copy.id)
  await expect.poll(async () => (await h.copies.list())[0]!.install?.state).toBe('running')
  expect(await refusal(h.copies.remove(copy.id, { evenWork: true }))).toMatch(
    /still being installed/,
  )
  expect(await refusal(h.start())).toMatch(/still being installed/)
  await h.copies.close()
  expect(await over).toMatchObject({ state: 'stopped' })
  expect(await refusal(h.start())).toMatch(/Score is being stopped/)
})

test('Git’s own look at the project finds none of the ignored files anywhere in the copy’s history', async () => {
  const h = copies()
  const { root } = (await h.start()).copy
  const all = inCopy(root, 'log', '--all', '--name-only', '--format=').split('\n')
  for (const name of IGNORED) expect(all).not.toContain(name)
  expect(inCopy(root, 'cat-file', '--batch-all-objects', '--batch')).not.toContain(SECRET)
})
