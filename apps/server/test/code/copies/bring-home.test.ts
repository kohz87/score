import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { createGoalHome } from '../../../src/code/copies/bring-home.ts'
import { createCopyGit } from '../../../src/code/copies/copy-git.ts'
import { NO_ROWS, refusal } from '../git/helpers.ts'
import { allow, askNow, cardOf, serve } from '../remote/helpers.ts'
import { CHAT, commitIn, copies, everything, inCopy } from './helpers.ts'

// Decision 243: the work of a goal goes into the person's folder only with their press, whole or not at all.

vi.setConfig({ testTimeout: 180_000 })

function homes(author: { name: string; email: string } | null = null) {
  const h = copies()
  const { at } = h
  // Else the test's own unsaved files are in the way.
  at.run('add', '-A')
  const server = serve(at)
  const git = createCopyGit({ sandbox: at.box, rows: NO_ROWS, sleep: async () => {}, home: at.home }) // prettier-ignore
  const home = createGoalHome({
    ...{ db: at.at.db, folders: at.at.folders, git, remote: server.remote },
    ...{ author: () => author, clock: () => at.clock.now() },
  })
  const begin = async (branch = 'work') => {
    const { root } = (await h.start(branch)).copy
    return { root, branch }
  }
  return { ...h, server, home, begin, own: at.at.own }
}
/** All that a person could notice: files, index, branches, and where the folder stands. */
const stand = ({ at }: ReturnType<typeof homes>) => ({
  files: everything(at.at.own, [path.join(at.at.own, '.git')]),
  refs: at.run('for-each-ref'),
  status: at.run('status', '--porcelain=v2', '--branch'),
  staged: at.run('ls-files', '--stage'),
})

test('a merge without anything new in the project goes straight forward, and the branch stays in both', async () => {
  const h = homes()
  const work = await h.begin()
  const tip = commitIn(work.root, 'new.txt', 'new')
  const seen = await h.home.look(work)
  expect(seen).toEqual({ into: 'main', head: h.at.head(), tip })
  expect(await h.home.has(work, 'main', tip)).toBe(false)
  await h.home.merge(work, seen)
  expect(await h.home.has(work, 'main', tip)).toBe(true)
  expect(h.at.head()).toBe(tip)
  expect(h.at.run('rev-parse', 'work').trim()).toBe(tip)
  expect(inCopy(work.root, 'rev-parse', 'work').trim()).toBe(tip)
  expect(fs.readFileSync(path.join(h.own, 'new.txt'), 'utf8')).toBe('new')
  expect(h.at.run('status', '--porcelain')).toBe('')
  // Nothing was sent anywhere, and nothing of the way lies about.
  expect([h.at.arrived(), h.at.arrived('work')]).toEqual([null, null])
  expect(fs.existsSync(path.join(h.own, '.git/score-transfer'))).toBe(false)
  // Once more does nothing more.
  await h.home.merge(work, await h.home.look(work))
  expect(h.at.head()).toBe(tip)
})

test('with commits on both sides they are joined in one commit of the person’s name', async () => {
  const h = homes({ name: 'Atlas', email: 'atlas@example.com' })
  const work = await h.begin()
  const tip = commitIn(work.root, 'theirs.txt', 'theirs')
  const mine = h.at.commit('mine.txt', 'mine')
  await h.home.merge(work, await h.home.look(work))
  expect(h.at.run('log', '-1', '--format=%P|%an|%ce|%s').trim()).toBe(
    `${mine} ${tip}|Atlas|atlas@example.com|Merge work, a goal in Score`,
  )
  for (const name of ['theirs.txt', 'mine.txt'])
    expect(fs.existsSync(path.join(h.own, name))).toBe(true)
  expect(h.at.run('status', '--porcelain')).toBe('')
})

test('a project says whether there is anywhere to push to (LW-t-13)', async () => {
  const h = homes()
  const work = await h.begin()
  expect(await h.home.hasRemote(work)).toBe(true)
  h.at.run('remote', 'remove', 'origin')
  expect(await h.home.hasRemote(work)).toBe(false)
})

test('what doesn’t fit, an unclean folder and a file in the way change nothing', async () => {
  const h = homes()
  const work = await h.begin()
  commitIn(work.root, 'a.txt', 'theirs\n')
  commitIn(work.root, 'local-only.txt', 'theirs')
  const seen = await h.home.look(work)

  // Ignored in the project, so Git calls it clean.
  let before = stand(h)
  expect(await refusal(h.home.merge(work, seen))).toMatch(/409.*would overwrite files/)
  expect(stand(h)).toEqual(before)

  h.at.put('open.txt', 'x')
  before = stand(h)
  expect(await refusal(h.home.look(work))).toMatch(/has a file that isn’t committed/)
  expect(await refusal(h.home.merge(work, seen))).toMatch(/files that aren’t committed/)
  expect(stand(h)).toEqual(before)
  fs.rmSync(path.join(h.own, 'open.txt'))

  h.at.commit('a.txt', 'mine\n')
  before = stand(h)
  // Seen before that commit.
  expect(await refusal(h.home.merge(work, seen))).toMatch(/changed since you looked/)
  expect(await refusal(h.home.merge(work, await h.home.look(work)))).toMatch(
    /changed the same lines, so nothing was changed/,
  )
  expect(stand(h)).toEqual(before)
  expect(before.refs).not.toContain('refs/heads/work')
})

test('work that isn’t committed, a branch of the same name and a copy that is gone are said', async () => {
  const h = homes()
  const work = await h.begin()
  const tip = commitIn(work.root, 'new.txt', 'new')
  fs.writeFileSync(path.join(work.root, 'open.txt'), 'x')
  expect(await refusal(h.home.look(work))).toMatch(/not all of the work would come along/)
  fs.rmSync(path.join(work.root, 'open.txt'))
  const seen = await h.home.look(work)
  commitIn(work.root, 'more.txt', 'more')
  expect(await refusal(h.home.merge(work, seen))).toMatch(/work has changed since you looked/)
  inCopy(work.root, 'reset', '-q', '--hard', tip)
  h.at.run('switch', '-qc', 'work')
  expect(await refusal(h.home.look(work))).toMatch(/is on work itself/)
  h.at.commit('b.txt', 'b')
  h.at.run('switch', '-q', 'main')
  const before = stand(h)
  expect(await refusal(h.home.merge(work, seen))).toMatch(/There is a branch with this name/)
  expect(stand(h)).toEqual(before)
  await h.copies.remove((await h.copies.look(CHAT)).copy!.id, { evenWork: true })
  expect(await refusal(h.home.look(work))).toMatch(/isn’t there any more/)
})

test('a push makes the question of every push, for the goal’s branch or for the one it was merged into', async () => {
  const h = homes()
  const work = await h.begin()
  const tip = commitIn(work.root, 'new.txt', 'new')
  const main = h.at.head()
  const ask = await h.home.push(work, null)
  expect(cardOf(ask)).toMatchObject({ branch: 'work', address: h.at.bare })
  expect([h.at.arrived('work'), h.at.head()]).toEqual([null, main])
  expect(askNow(h.server, ask.id).state).toBe('open')
  expect((await allow(h.server, ask)).state).toBe('ok')
  expect([h.at.arrived('work'), h.at.arrived('main')]).toEqual([tip, null])

  await h.home.merge(work, await h.home.look(work))
  const next = await h.home.push(work, 'main')
  expect(cardOf(next).branch).toBe('main')
  expect(h.at.arrived('main')).toBeNull()
})

test('whatever both sides changed: all of it is there afterwards, or nothing was changed', async () => {
  const h = homes()
  const names = ['a.txt', 'b.txt', 'd/c.txt']
  const change = fc.dictionary(fc.constantFrom(...names), fc.constantFrom('one\n', 'two\n', 'one\ntwo\n'), { minKeys: 1 }) // prettier-ignore
  let n = 0
  let refused = 0
  await fc.assert(
    fc.asyncProperty(change, change, async (theirs, mine) => {
      const work = await h.begin(`work-${(n += 1)}`)
      const old = Object.fromEntries(
        names.map((name) => [name, fs.existsSync(path.join(h.own, name)) ? fs.readFileSync(path.join(h.own, name), 'utf8') : null]),
      ) // prettier-ignore
      fs.mkdirSync(path.join(work.root, 'd'), { recursive: true })
      for (const [name, text] of Object.entries(theirs)) fs.writeFileSync(path.join(work.root, name), text) // prettier-ignore
      inCopy(work.root, 'add', '-A')
      inCopy(work.root, 'commit', '-q', '--allow-empty', '-m', 'Theirs')
      for (const [name, text] of Object.entries(mine)) h.at.put(name, text)
      h.at.run('add', '-A')
      h.at.run('commit', '-q', '--allow-empty', '-m', 'Mine')
      const before = stand(h)
      const seen = await h.home.look(work)
      const said = await h.home.merge(work, seen).then(() => null, String)
      if (said !== null) {
        refused += 1
        expect(said).toMatch(/changed the same lines/)
        expect(stand(h)).toEqual(before)
        return
      }
      expect(h.at.run('status', '--porcelain')).toBe('')
      for (const id of [seen.head, seen.tip]) h.at.run('merge-base', '--is-ancestor', id, 'HEAD')
      for (const name of names) {
        const now = fs.existsSync(path.join(h.own, name)) ? fs.readFileSync(path.join(h.own, name), 'utf8') : null // prettier-ignore
        const [a, b] = [theirs[name] ?? old[name], mine[name] ?? old[name]]
        if (a === b || b === old[name]) expect(now).toBe(a)
        else if (a === old[name]) expect(now).toBe(b)
      }
    }),
    { numRuns: 12 },
  )
  expect(refused).toBeLessThan(n)
})
