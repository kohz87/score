import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { bringable, bringAlong } from '../../../src/code/copies/bring-along.ts'
import { createCopyGit } from '../../../src/code/copies/copy-git.ts'
import { createGoalPlace } from '../../../src/code/copies/goal-place.ts'
import { attachmentNote } from '../../../src/domain/attachment-input.ts'
import { makeCheckSpawner } from '../../../src/runtimes/check/spawn-check.ts'
import { Workspace } from '../../../src/workspace/workspace.ts'
import { insertRow } from '../../db-helpers.ts'
import { gitIn, NO_ROWS, refusal } from '../git/helpers.ts'
import { NOW } from '../helpers.ts'
import { CHAT, copies, everything, inCopy, message } from './helpers.ts'

// Decision 241: a goal's work in its copy, with real Git: what counts as a change, what is committed, and what comes along.

vi.setConfig({ testTimeout: 60_000 })

function placed(free?: () => Promise<number>) {
  const all = copies()
  const { at, policy } = all
  const git = createCopyGit({
    sandbox: at.box,
    rows: NO_ROWS,
    sleep: async () => {},
    home: at.home,
  })
  const place = createGoalPlace({
    copies: all.copies,
    store: all.store,
    git,
    spawn: makeCheckSpawner(policy),
    refused: () => null,
    ...(free && { free }),
  })
  return { ...all, place, own: at.at.own }
}

test('before Start it is known when the disk is too full for the screen of an agent', async () => {
  const GB = 1024 ** 3
  const room = { left: 10 * GB }
  const { place } = placed(async () => {
    if (room.left < 0) throw new Error('No such folder')
    return room.left
  })
  expect((await place.look(CHAT)).lowDisk).toBeNull()
  room.left -= 1
  expect((await place.look(CHAT)).lowDisk).toEqual({ freeGb: 9, needsGb: 10 })
  // Nothing to say when it can't be looked at.
  room.left = -1
  expect((await place.look(CHAT)).lowDisk).toBeNull()
})

test('without a branch main or master with a commit the card says so in the Git row, in the words Start would pause with', async () => {
  const { place, at } = placed()
  at.run('branch', '-m', 'main', 'trunk')
  const { git, notes } = await place.look(CHAT)
  const why = git?.state === 'cant' ? git.why : ''
  expect(why).toMatch(/no branch “main” or “master” with a commit.*in your own terminal/)
  expect(notes).toEqual([])
  expect(await refusal(place.make(CHAT, []))).toBe(`409 conflict: ${why}`)
  at.run('branch', 'master')
  expect((await place.look(CHAT)).git).toEqual({ state: 'ready' })
})

test('the state of the copy is one id for the same files; a round’s commit is on its branch and nowhere else', async () => {
  const { place, own, at } = placed()
  const before = at.run('rev-parse', 'HEAD')
  const made = await place.make(CHAT, [])
  const root = made.root!
  const first = await place.save(CHAT, made, null)
  expect(await place.save(CHAT, made, null)).toEqual(first)
  expect(first.files).toEqual([])

  fs.writeFileSync(path.join(root, 'new.txt'), 'one\ntwo\n')
  const looked = await place.save(CHAT, made, null)
  expect(looked.tree).not.toBe(first.tree)
  expect(looked.files).toEqual([{ path: 'new.txt', added: 2, removed: 0 }])
  // Only looked at: nothing is staged or committed.
  expect(inCopy(root, 'status', '--porcelain').trim()).toBe('?? new.txt')

  const saved = await place.save(CHAT, made, 'Round 1 of a goal in Score')
  expect(saved.tree).toBe(looked.tree)
  expect(inCopy(root, 'status', '--porcelain')).toBe('')
  expect(inCopy(root, 'log', '-1', '--format=%s %D').trim()).toBe(`Round 1 of a goal in Score HEAD -> ${made.branch}`) // prettier-ignore
  // Nothing new, so no empty commit.
  expect((await place.save(CHAT, made, 'Round 2')).commit).toBe(saved.commit)
  expect(at.run('rev-parse', 'HEAD')).toBe(before)
  expect(fs.existsSync(path.join(own, 'new.txt'))).toBe(false)
  // Undone by hand, it is the same as at first.
  fs.rmSync(path.join(root, 'new.txt'))
  expect((await place.save(CHAT, made, null)).tree).toBe(first.tree)
})

test('what an agent committed itself counts, and a copy on another branch gets no commit', async () => {
  const { place } = placed()
  const made = await place.make(CHAT, [])
  const root = made.root!
  fs.writeFileSync(path.join(root, 'mine.txt'), 'x\n')
  inCopy(root, 'add', 'mine.txt')
  inCopy(root, 'commit', '-qm', 'By the agent')
  expect((await place.save(CHAT, made, 'Round 1')).files.map((file) => file.path)).toEqual(['mine.txt']) // prettier-ignore
  inCopy(root, 'switch', '-qc', 'elsewhere')
  fs.writeFileSync(path.join(root, 'more.txt'), 'x\n')
  expect(await place.save(CHAT, made, 'Round 2')).toMatchObject({ commit: null, trouble: expect.stringContaining(`isn’t on its branch ${made.branch}`) }) // prettier-ignore
  expect(inCopy(root, 'log', '-1', '--format=%s').trim()).toBe('By the agent')
})

test('what isn’t in Git is named before Start, but for what can be ticked and what is made again', async () => {
  const { place, at } = placed()
  at.put('CLAUDE.local.md', 'Mine')
  at.put('package.json', '{}')
  at.put('node_modules/a/index.js', 'x')
  for (const name of ['uploads/b.txt', 'new/deep/a.txt']) at.put(name, 'x')
  at.put('a.txt', 'changed, and the copy has it as it was committed')
  const { leftOut, stays } = await place.look(CHAT)
  expect(leftOut).toContain('CLAUDE.local.md')
  expect(stays).toEqual({
    first: [
      { name: 'data.sqlite', count: 1 },
      { name: 'local-only.txt', count: 1 },
      { name: 'new/deep/a.txt', count: 1 },
      { name: 'package.json', count: 1 },
      { name: 'settings.env', count: 1 },
      { name: 'uploads/', count: 2 },
    ],
    ...{ places: 6, files: 7 },
  })
})

test('the next goal of the chat goes on in the same folder on a new branch', async () => {
  const { place } = placed()
  const one = await place.make(CHAT, [])
  fs.writeFileSync(path.join(one.root!, 'of-round-one.txt'), 'x')
  await place.save(CHAT, one, 'Round 1')
  const two = await place.make(CHAT, [])
  expect(two.root).toBe(one.root)
  expect(two.branch).not.toBe(one.branch)
  expect(fs.existsSync(path.join(two.root!, 'of-round-one.txt'))).toBe(false)
})

test('NEW RF-9: an attachment lies in the goal’s copy, also for the next goal, and is never in its work', async () => {
  const { place, at, policy, copies: all } = placed()
  const bytes = Buffer.from('%PDF-1.4 made up')
  const attach = async (root: string) => {
    const workspace = await Workspace.open(root, policy)
    const file = { mediaId: 'm', name: 'plan.pdf', contentType: 'application/pdf', size: bytes.length } // prettier-ignore
    await attachmentNote({
      ...{ agentId: 'builder', documents: [{ ...file, load: () => bytes }], references: [] },
      ...{ day: '2026-12-30', workspace: () => Promise.resolve(workspace) },
    })
  }
  const name = 'attachments/2026-12-30/plan.pdf'
  // Before the goal it lies in the project, and the card names it as one that stays there.
  await attach(at.at.own)
  const { stays, notes } = await place.look(CHAT)
  expect(stays!.first).toContainEqual({ name, count: 1 })
  expect(notes.join(' ')).not.toContain('committed, so the copy')

  const one = await place.make(CHAT, [])
  const root = one.root!
  await attach(root)
  expect(fs.readFileSync(path.join(root, name))).toEqual(bytes)
  expect(inCopy(root, 'status', '--porcelain')).toBe('')
  fs.writeFileSync(path.join(root, 'work.txt'), 'x')
  expect((await place.save(CHAT, one, 'Round 1')).files.map((file) => file.path)).toEqual(['work.txt']) // prettier-ignore
  await place.make(CHAT, [])
  expect(fs.readFileSync(path.join(root, name))).toEqual(bytes)
  // Score's own list isn't counted among what is only in the copy; one that somebody wrote in is.
  const id = (await all.look(CHAT)).copy!.id
  expect((await all.lost(id)).lost).toContain('1 file that Git ignores')
  fs.appendFileSync(path.join(root, path.dirname(name), '.gitignore'), '# mine\n')
  expect((await all.lost(id)).lost).toContain('2 files that Git ignores')
})

// docs/bugs/v2.md: Start said "ready", and then the goal paused: "Remove the copy, then start again", which nothing on the page did.
test('the chat got another folder: the next goal gets a copy of that one, and the old copy stays whole until it is removed', async () => {
  const all = placed()
  const { place, at } = all
  const { sqlite } = at.at.db
  const move = (to: string) => {
    at.at.team.get('builder')!.cwd = to
    sqlite.prepare('UPDATE coding_agents SET workspace = ?').run(to)
  }
  at.put('mine.txt', 'Mine')
  const one = await place.make(CHAT, ['mine.txt'])
  fs.writeFileSync(path.join(one.root!, 'made.txt'), 'x')
  await place.save(CHAT, one, 'Round 1')
  fs.writeFileSync(path.join(one.root!, 'open.txt'), 'x')
  const kept = everything(one.root!)
  gitIn(at.at.home, ['clone', '-q', at.at.own, at.at.site])
  fs.writeFileSync(path.join(at.at.site, 'site.txt'), 'x')
  gitIn(at.at.site, ['add', 'site.txt'])
  gitIn(at.at.site, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'Site']) // prettier-ignore
  move(at.at.site)

  // As it is by then: the next goal stands in the chat and has no copy yet.
  message(at, 'm-g')
  const goal = { id: 'g', room_id: 'room', job_id: 'chat', created_at: NOW, updated_at: NOW }
  insertRow(sqlite, 'goals', { ...goal, message_id: 'm-g', state: 'waiting', started_at: NOW })
  insertRow(sqlite, 'goal_work', { goal_id: 'g', job_id: 'job', message_id: 'm-g' })
  sqlite.exec("UPDATE message_runs SET state = 'completed'")
  expect((await all.copies.look(CHAT)).copy).toBeNull()
  const before = [{ root: one.root!, brought: one.brought ?? [] }]
  const two = await place.make(CHAT, [], { before })
  expect(two.root).not.toBe(one.root)
  expect(two.note).toContain('The old copy is kept')
  expect(fs.existsSync(path.join(two.root!, 'site.txt'))).toBe(true)
  expect(everything(one.root!)).toEqual(kept)
  // The one after it goes on there as always.
  expect((await place.make(CHAT, [])).root).toBe(two.root)

  // What would be lost is still told by the project that it was made from.
  const { lost, seen } = await place.oldCopy!.lost(one.root!)
  expect(lost).toBe('This copy still has 1 file that isn’t committed and 1 branch or stash that isn’t merged.') // prettier-ignore
  expect(await refusal(place.oldCopy!.remove(one.root!, 'another'))).toContain(lost)
  expect(fs.existsSync(one.root!)).toBe(true)
  await place.oldCopy!.remove(one.root!, seen)
  expect(fs.existsSync(one.root!)).toBe(false)
  expect(fs.existsSync(two.root!)).toBe(true)
  expect(all.errors).toEqual([])
})

test('the main branch got another name: a new copy too; and with the old project gone, that is what is said of the old copy', async () => {
  const { place, at, own } = placed()
  const one = await place.make(CHAT, [])
  at.run('branch', '-m', 'main', 'master')
  const two = await place.make(CHAT, [])
  expect(two.root).not.toBe(one.root)
  expect((await place.oldCopy!.lost(one.root!)).lost).toBeNull()
  fs.renameSync(own, `${own}-away`)
  const { lost, seen } = await place.oldCopy!.lost(one.root!)
  expect(lost).toMatch(/can’t tell what is merged/)
  await place.oldCopy!.remove(one.root!, seen)
  expect(fs.existsSync(one.root!)).toBe(false)
})

test('a ticked file comes along and is never committed; keys and links never do', async () => {
  const { place, own, at } = placed()
  at.put('CLAUDE.local.md', 'Mine')
  at.put('.claude/commands/go now.md', 'Go')
  at.put('.claude/hooks/.env', 'KEY=1')
  fs.symlinkSync('/etc/hostname', path.join(own, '.claude/hooks/link'))
  const before = everything(own)
  const { leftOut } = await place.look(CHAT)
  expect(leftOut).toContain('CLAUDE.local.md')
  expect(leftOut).toContain('.claude/commands/go now.md')
  expect(leftOut.join()).not.toMatch(/\.env|\.git\//)

  const wanted = ['CLAUDE.local.md', '.claude/commands/go now.md', '.claude/hooks/link', '.claude/hooks/.env', 'settings.env'] // prettier-ignore
  const made = await place.make(CHAT, wanted)
  const root = made.root!
  expect(fs.readFileSync(path.join(root, 'CLAUDE.local.md'), 'utf8')).toBe('Mine')
  expect(fs.readFileSync(path.join(root, '.claude/commands/go now.md'), 'utf8')).toBe('Go')
  for (const name of wanted.slice(2)) {
    expect(fs.existsSync(path.join(root, name))).toBe(false)
    expect(made.note).toContain(name)
  }
  const saved = await place.save(CHAT, made, 'Round 1')
  expect([saved.files, inCopy(root, 'status', '--porcelain')]).toEqual([[], ''])
  // The project is as it was.
  expect(everything(own)).toEqual(before)
})

test('any name that comes along is ignored by Git, and no other one is', async () => {
  const { place } = placed()
  const { root } = await place.make(CHAT, [])
  const source = path.join(path.dirname(root!), 'source')
  const name = fc.stringMatching(/^[a-z *?[\]!#()+@~-]{1,12}$/).filter((one) => one.trim() === one && !/^[.]/.test(one)) // prettier-ignore
  let n = 0
  await fc.assert(
    fc.asyncProperty(name, async (one) => {
      const folder = `d${++n}`
      const name1 = `${folder}/${one}`
      fs.mkdirSync(path.join(source, folder), { recursive: true })
      fs.writeFileSync(path.join(source, folder, one), 'x')
      expect(
        (await bringAlong(source, root!, [name1], () => undefined, new Set([name1]))).missed,
      ).toEqual([])
      fs.writeFileSync(path.join(root!, folder, `${one}x`), 'other')
      const rest = inCopy(root!, 'status', '--porcelain', '-z', '-uall', '--', folder)
      expect(rest).toBe(`?? ${folder}/${one}x\0`)
    }),
    { numRuns: 40 },
  )
})

test('only what lies in the project itself is offered', () => {
  const at = (where: 'above' | 'project' | 'person', name: string) => ({ kind: 'settings' as const, where, path: name }) // prettier-ignore
  const leftOut = [at('above', '/p/CLAUDE.md'), at('project', '/p/a/.mcp.json'), at('person', '/h/m'), at('project', '/p/a/.git/hooks'), at('project', '/p/a/.gitmodules')] // prettier-ignore
  expect(bringable({ source: '/p/a', leftOut })).toEqual(['.mcp.json'])
})

test('Score runs a command there and says in a line how it ended; Stop ends it', async () => {
  const { place } = placed()
  const made = await place.make(CHAT, [])
  const never = new AbortController().signal
  const run = (command: string, signal = never) => place.run(CHAT, made, command, signal)
  expect(await run('git status')).toEqual({ met: true, note: '' })
  expect(await run('sh -c "echo first; echo broken; exit 3"')).toEqual({ met: false, note: 'It ended with 3: broken' }) // prettier-ignore
  expect(await run('no-such-program-here')).toMatchObject({ met: false })
  expect(await run("echo 'open")).toMatchObject({ met: false })
  const late = await place.run(CHAT, made, 'sleep 30', never, 0.005)
  expect(late).toEqual({ met: false, note: 'It took more than 0.005 minutes, so Score stopped it.', late: true }) // prettier-ignore
  const stop = new AbortController()
  const began = Date.now()
  const long = run('sleep 30', stop.signal)
  setTimeout(() => stop.abort(), 200)
  expect(await long).toMatchObject({ met: false })
  expect(Date.now() - began).toBeLessThan(10_000)
})
