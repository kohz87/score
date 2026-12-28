import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { createGoalHome } from '../../../src/code/copies/bring-home.ts'
import { createCopyGit } from '../../../src/code/copies/copy-git.ts'
import { createGoalPlace } from '../../../src/code/copies/goal-place.ts'
import { HoldsBrought, type MadePlace } from '../../../src/domain/goals/work/place.ts'
import { makeCheckSpawner } from '../../../src/runtimes/check/spawn-check.ts'
import { NO_ROWS, refusal } from '../git/helpers.ts'
import { serve } from '../remote/helpers.ts'
import { CHAT, copies, inCopy } from './helpers.ts'

// Decision 241, with real Git: what was only brought along for a goal is never committed by Score, and what an agent commits itself
// goes nowhere. Ignore files don't matter for that.

vi.setConfig({ testTimeout: 240_000 })

const NAME = '.claude/settings.json'
const TEXT = '{"env":{"DATABASE_URL":"postgres://atlas:PEAR@db/a"}}\n'
function placed() {
  const all = copies()
  const { at, policy } = all
  at.run('add', '-A')
  const git = createCopyGit({ sandbox: at.box, rows: NO_ROWS, sleep: async () => {}, home: at.home }) // prettier-ignore
  const home = createGoalHome({
    ...{ db: at.at.db, folders: at.at.folders, git, remote: serve(at).remote },
    ...{ author: () => null, clock: () => at.clock.now() },
  })
  const place = createGoalPlace({
    copies: all.copies,
    store: all.store,
    git,
    spawn: makeCheckSpawner(policy),
    refused: () => null,
    home,
  })
  const begin = async (ignore: string): Promise<MadePlace & { root: string; branch: string }> => {
    // What the project of these tests ignores anyway, then the odd ones.
    at.commit('.gitignore', `*.env\nuploads/\n*.sqlite\n${ignore}`)
    at.put(NAME, TEXT)
    const made = await place.make(CHAT, [], { withKeys: [NAME] })
    expect(made.brought!.map(({ name }) => name)).toEqual([NAME])
    return { ...made, root: made.root!, branch: made.branch! }
  }
  return { ...all, place, home, begin }
}
const inCommits = (root: string) =>
  inCopy(root, 'log', '-p', '-m', '--text', '--all').includes('PEAR')
const commit = (root: string) => {
  inCopy(root, 'add', '-A', '-f')
  inCopy(root, 'commit', '-qm', 'By the agent', '--allow-empty')
}

test('a rule of the project that takes the file back in commits nothing, and the work still goes home', async () => {
  const { place, home, begin, at } = placed()
  const made = await begin('.claude/*\n!.claude/settings.json\n')
  fs.writeFileSync(path.join(made.root, 'work.txt'), 'x\n')
  const saved = await place.save(CHAT, made, 'Round 1')
  expect(saved).toMatchObject({ files: [{ path: 'work.txt' }], trouble: null, isGrave: false })
  expect(inCommits(made.root)).toBe(false)
  fs.rmSync(path.join(at.at.own, '.claude'), { recursive: true })
  await home.merge(made, await home.look(made))
  expect(fs.existsSync(path.join(at.at.own, 'work.txt'))).toBe(true)
  expect(at.run('ls-files', '.claude')).toBe('')
})

test('whatever the ignore files say and the agent does: no commit of Score has it, and one of the agent stops the way home', async () => {
  const { place, home, begin } = placed()
  const line = fc.constantFrom('!.claude/settings.json', '!*', '*', '!.claude/', '!/.claude/**', '.claude/*', '!*.json', '# x', '\\!x', '!.CLAUDE/', '/work.txt') // prettier-ignore
  const nested = fc.option(fc.constantFrom('!settings.json\n', '!*\n'), { nil: null })
  const does = fc.constantFrom<{ name: string; act: (root: string) => void; grave?: boolean }>(
    { name: 'nothing', act: () => undefined },
    { name: 'stages it', act: (root) => void inCopy(root, 'add', '-f', NAME) },
    {
      name: 'changes it in a folder with capitals',
      act: (root) => {
        fs.renameSync(path.join(root, '.claude'), path.join(root, '.Claude'))
        fs.appendFileSync(path.join(root, '.Claude/settings.json'), '\n')
      },
    },
    {
      name: 'moves the folder',
      act: (root) => fs.renameSync(path.join(root, '.claude'), path.join(root, 'moved')),
    },
    {
      name: 'copies it with other line ends',
      act: (root) => fs.copyFileSync(path.join(root, NAME), path.join(root, 'copy.txt')),
    },
    { name: 'commits it', act: commit, grave: true },
    {
      name: 'commits a copy of it and takes it out again',
      act: (root) => {
        fs.copyFileSync(path.join(root, NAME), path.join(root, 'copy.txt'))
        inCopy(root, 'add', '-f', 'copy.txt')
        inCopy(root, 'commit', '-qm', 'In')
        inCopy(root, 'rm', '-q', 'copy.txt')
        inCopy(root, 'commit', '-qm', 'Out')
      },
      grave: true,
    },
    {
      name: 'brings it in with a merge',
      act: (root) => {
        const on = inCopy(root, 'branch', '--show-current').trim()
        const side = `${on}-side`
        inCopy(root, 'switch', '-qc', side)
        commit(root)
        inCopy(root, 'switch', '-q', on)
        inCopy(root, 'merge', '-q', '--no-ff', '--no-edit', side)
      },
      grave: true,
    },
  )
  let n = 0
  await fc.assert(
    fc.asyncProperty(fc.array(line, { maxLength: 5 }), nested, does, async (lines, own, agent) => {
      const made = await begin(`${lines.join('\n')}\n# ${++n}\n`)
      if (own !== null) fs.writeFileSync(path.join(made.root, '.claude/.gitignore'), own)
      agent.act(made.root)
      fs.writeFileSync(path.join(made.root, 'work.txt'), String(n))
      const before = inCopy(made.root, 'rev-parse', 'HEAD')
      const saved = await place.save(CHAT, made, 'Round 1')
      const since = inCopy(made.root, 'log', '-p', '-m', '--text', `${made.base}..${made.branch}`)
      expect(since.includes('PEAR'), agent.name).toBe(agent.grave === true)
      expect(saved.isGrave).toBe(agent.grave === true)
      if (!agent.grave) return
      // Nothing on top of it, and nobody gets it.
      expect(inCopy(made.root, 'rev-parse', 'HEAD')).toBe(before)
      expect(saved.trouble).toMatch(/settings\.json|copy\.txt/)
      const seen = { into: 'main', head: made.base!, tip: before.trim() }
      for (const way of [
        () => home.look(made),
        () => home.merge(made, seen),
        () => home.push(made, null),
      ])
        expect(await refusal(way())).toMatch(/only brought along for a goal/)
    }),
    { numRuns: 30 },
  )
})

test('once it is out of every commit, all goes on', async () => {
  const { place, home, begin } = placed()
  const made = await begin('.claude/\n')
  commit(made.root)
  expect((await place.save(CHAT, made, null)).isGrave).toBe(true)
  inCopy(made.root, 'reset', '-q', '--soft', made.base!)
  inCopy(made.root, 'reset', '-q')
  fs.writeFileSync(path.join(made.root, 'work.txt'), 'x')
  expect(await place.save(CHAT, made, 'Round 1')).toMatchObject({ isGrave: false, trouble: null })
  expect((await home.look(made)).into).toBe('main')
})

test('what another goal of the project brought goes nowhere either: unticked, in a new copy, with the goals and copies gone', async () => {
  const { place, home, begin, at, copies: all } = placed()
  const one = await begin('# x\n')
  commit(one.root)
  expect((await place.save(CHAT, one, 'Round 1')).isGrave).toBe(true)
  const before = [{ root: one.root, brought: one.brought! }]
  const stops = async (made: MadePlace) => {
    inCopy(made.root!, 'merge', '-q', '--no-ff', '--no-edit', 'theirs')
    const saved = await place.save(CHAT, made, 'Round 1')
    expect(saved).toMatchObject({ isGrave: true })
    expect(saved.trouble).toContain(NAME)
    const work = { ...made, root: made.root!, branch: made.branch! }
    const seen = { into: 'main', head: made.base!, tip: inCopy(work.root, 'rev-parse', 'HEAD').trim() } // prettier-ignore
    for (const way of [
      () => home.look(work),
      () => home.merge(work, seen),
      () => home.push(work, null),
    ])
      // prettier-ignore
      await expect(way()).rejects.toBeInstanceOf(HoldsBrought)
  }
  // The next goal of the chat doesn't have it, and its agent takes the branch of the first one in.
  inCopy(one.root, 'branch', 'theirs', one.branch)
  const two = await place.make(CHAT, [], { before })
  expect([two.root, two.brought]).toEqual([one.root, []])
  await stops(two)

  // In a new copy the branch isn't there. It can still be fetched, and nothing in Score names the first goal any more.
  await all.setAside(one.root)
  const three = await place.make(CHAT, [], {})
  expect(three.root).not.toBe(one.root)
  expect(inCopy(three.root!, 'branch', '--list', 'theirs')).toBe('')
  inCopy(three.root!, 'fetch', '-q', one.root, 'theirs:theirs')
  for (const copy of await all.list())
    if (copy.root === one.root) await all.remove(copy.id, { evenWork: true })
  await stops(three)
  expect(at.run('log', '-p', '--all')).not.toContain('PEAR')
})

/** A later goal of the project, without the file that an earlier one brought. */
async function later() {
  const all = placed()
  const { begin, place, store, at, copies: work } = all
  const one = await begin('# x\n')
  fs.rmSync(path.join(at.at.own, '.claude'), { recursive: true })
  const made = await place.make(CHAT, [], { before: [{ root: one.root, brought: one.brought! }] })
  const { source } = await work.look(CHAT)
  const goal = { ...made, root: made.root!, branch: made.branch! }
  fs.mkdirSync(path.join(goal.root, '.claude'), { recursive: true })
  const put = (text: string, name = NAME) => fs.writeFileSync(path.join(goal.root, name), text)
  const committed = () => inCopy(goal.root, 'ls-tree', '-r', '--name-only', goal.branch).split('\n')
  return { ...all, goal, put, committed, never: () => store.neverIn(source), source }
}
const OTHER = '{"permissions":{"allow":[]}}\n'

test('a new file of such a name is told, and saved only after the person said that it is another one', async () => {
  const { place, home, goal, put, committed, never, store, source, begin } = await later()
  put(OTHER)
  put('x\n', 'work.txt')
  const first = await place.save(CHAT, goal, 'Round 1')
  expect(first).toMatchObject({ files: [{ path: 'work.txt' }], trouble: null, notSaved: [{ path: NAME, canSave: true }] }) // prettier-ignore
  expect(committed()).not.toContain(NAME)
  // Another name can't be let go in passing.
  expect(await refusal(place.saveName!(CHAT, goal, 'work.txt', null))).toMatch(/changed or is gone/)
  expect(never().freed).toEqual([])

  const { saved, before } = await place.saveName!(CHAT, goal, NAME, 'After the end')
  expect(saved).toMatchObject({ notSaved: [], trouble: null })
  expect([before, saved.commit === before]).toEqual([first.commit, false])
  expect(committed()).toContain(NAME)
  expect((await home.look(goal)).into).toBe('main')
  // An open change of it counts again before Merge, now that it would come along.
  put(`${OTHER}\n`)
  expect(await refusal(home.look(goal))).toMatch(/isn’t committed|isn’t/)

  // Its first text stays out for ever, also under the name that was let go.
  put(TEXT)
  const back = await place.save(CHAT, goal, 'Round 2')
  expect(back.trouble).toContain(NAME)
  expect(inCommits(goal.root)).toBe(false)

  // Brought along again, it is the person's own once more.
  store.remember(source, { name: 'x', place: 'elsewhere.json', ids: [] })
  expect(never().freed).toEqual([NAME])
  fs.rmSync(path.join(goal.root, NAME))
  await place.save(CHAT, goal, 'Round 3')
  await begin('# y\n')
  expect(never().freed).toEqual([])
})

test('the text that was brought is never let go, nor a file of this goal’s own', async () => {
  const { place, goal, put, never, begin } = await later()
  put(TEXT)
  expect((await place.save(CHAT, goal, 'Round 1')).notSaved).toEqual([{ path: NAME, canSave: false }]) // prettier-ignore
  expect(await refusal(place.saveName!(CHAT, goal, NAME, null))).toMatch(/never saved/)
  fs.rmSync(path.join(goal.root, NAME))
  const own = await begin('# z\n')
  fs.writeFileSync(path.join(own.root, NAME), OTHER)
  // The person ticked it for this goal, so there is nothing to tell.
  expect((await place.save(CHAT, own, 'Round 1')).notSaved).toEqual([])
  commit(own.root)
  expect(await place.save(CHAT, own, null)).toMatchObject({ isGrave: true, held: [{ path: NAME, canSave: false }] }) // prettier-ignore
  expect(await refusal(place.saveName!(CHAT, own, NAME, null))).toMatch(/never saved/)
  expect(never().freed).toEqual([])
})

test('one that an agent committed may stay after the person’s word, unless the brought text is in any commit', async () => {
  const { place, home, goal, put } = await later()
  put(OTHER)
  commit(goal.root)
  const held = await place.save(CHAT, goal, 'Round 1')
  expect(held).toMatchObject({ isGrave: true, held: [{ path: NAME, canSave: true }], notSaved: [] })
  put(TEXT)
  commit(goal.root)
  put(OTHER)
  commit(goal.root)
  expect((await place.save(CHAT, goal, null)).held).toEqual([{ path: NAME, canSave: false }])
  expect(await refusal(place.saveName!(CHAT, goal, NAME, null))).toMatch(/never saved/)
  inCopy(goal.root, 'reset', '-q', '--hard', 'HEAD~2')
  const { saved } = await place.saveName!(CHAT, goal, NAME, null)
  expect(saved).toMatchObject({ isGrave: false, held: [], trouble: null })
  expect((await home.look(goal)).into).toBe('main')
})

test('whatever stands in such a file: it can be let go exactly when its text was never brought', async () => {
  const { place, goal, put, store, source } = await later()
  const text = fc.oneof(fc.constant(TEXT), fc.constant(TEXT.replace('\n', '\r\n')), fc.string({ minLength: 1 })) // prettier-ignore
  await fc.assert(
    fc.asyncProperty(text, async (said) => {
      put(said)
      const [file] = (await place.save(CHAT, goal, null)).notSaved!
      expect(file).toEqual({ path: NAME, canSave: !said.includes('PEAR') })
      expect(store.neverIn(source).freed).toEqual([])
    }),
    { numRuns: 12 },
  )
})

test('a file that couldn’t be written all the way counts as well', async () => {
  const { place, at, copies: all, store } = placed()
  at.commit('.gitignore', '*.env\nuploads/\n*.sqlite\n')
  at.put(NAME, TEXT)
  const { source } = await all.look(CHAT)
  const seen: string[][] = []
  const watched = createGoalPlace({
    ...{ copies: all, git: {} as never, spawn: () => Promise.reject(new Error()) },
    refused: () => null,
    store: {
      ...store,
      remember: (...of) => {
        store.remember(...of)
        const [copy] = store.all()
        seen.push(store.neverIn(source).names)
        expect(fs.existsSync(path.join(copy!.root, NAME))).toBe(false)
        throw new Error('Score is stopped here.')
      },
    },
  })
  expect((await watched.make(CHAT, [], { withKeys: [NAME] })).brought).toEqual([])
  expect(seen).toEqual([[NAME]])
  expect((await place.make(CHAT, [], {})).brought).toEqual([])
  expect(store.neverIn(source).names).toEqual([NAME])
  expect(store.neverIn('/another/project')).toEqual({ names: [], ids: [], freed: [] })
})

test('a text that the project has itself is no secret', async () => {
  const { place, begin, at } = placed()
  at.commit('shared.json', TEXT)
  const made = await begin('')
  fs.copyFileSync(path.join(made.root, 'shared.json'), path.join(made.root, 'more.json'))
  expect(await place.save(CHAT, made, 'Round 1')).toMatchObject({ files: [{ path: 'more.json' }], trouble: null }) // prettier-ignore
})
