import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { createCopyGit } from '../../../src/code/copies/copy-git.ts'
import { createGoalPlace } from '../../../src/code/copies/goal-place.ts'
import { makeCheckSpawner } from '../../../src/runtimes/check/spawn-check.ts'
import { dir } from '../../db-helpers.ts'
import { gitIn, NO_ROWS, refusal } from '../git/helpers.ts'
import { place as newPlace } from '../helpers.ts'
import { world } from '../remote/helpers.ts'
import { CHAT, commitIn, copies, everything, inCopy } from './helpers.ts'
import { DAY, failing, far, isFar, started, yes } from './removed-helpers.ts'

// Decision 259: nothing of a copy is deleted at once. What isn't a known folder of packages or a cache lies in Score's own data folder
// for 30 days, whatever Score could tell of it (BUGS NEW GG-20 to GG-23).

vi.setConfig({ testTimeout: 120_000 })
test('files in the folders above a copy are named and kept (BUG NEW GG-20)', async () => {
  const { h, copy, mine } = await started(2)
  const above = path.dirname(path.dirname(copy.root))
  expect(path.basename(above)).toBe(`${copy.id}.above`)
  fs.mkdirSync(path.join(above, '.claude'))
  fs.writeFileSync(path.join(above, '.claude/notes.md'), 'theirs')
  const told = await h.copies.lost(copy.id)
  expect(told.lost).toBe('This copy still has 1 file in the folders above it.')
  expect(told.kept).toEqual([{ name: 'Above the copy', count: 1 }])
  fs.writeFileSync(path.join(above, '.claude/notes.md'), 'other!')
  expect((await h.copies.lost(copy.id)).seen).not.toBe(told.seen)
  await yes(h, copy.id)
  expect(fs.readdirSync(h.place)).toEqual([])
  expect(fs.readFileSync(path.join(mine, '.claude/notes.md'), 'utf8')).toBe('other!')
})

test('what is left out of Git is told by folder, those of people and agents first, known caches last (BUG NEW GG-21)', async () => {
  const { h, copy, put, mine } = await started()
  put('.git/info/exclude', '.mypy_cache/\n.output/\n.pytest_cache/\n.next/\n')
  put('package.json', '{}')
  for (let n = 0; n < 330; n += 1) put(`.mypy_cache/${n % 7}/${n}.json`)
  put('.output/a')
  put('.pytest_cache/b')
  put('uploads/agent-report.md', 'report')
  put('.next/own.txt')
  put('node_modules/a/index.js')
  const told = await h.copies.lost(copy.id)
  expect(told.kept).toEqual([
    { name: 'package.json', count: 1 },
    { name: 'uploads/agent-report.md', count: 1 },
    { name: '.mypy_cache/', count: 330 },
    { name: '.output/a', count: 1 },
    { name: '.pytest_cache/b', count: 1 },
  ])
  expect(told.goes).toEqual(['.next', 'node_modules'])
  expect(told).toMatchObject({ days: 30, stays: null })
  expect(told.where).toBe(path.join('~', path.relative(h.at.at.home, path.dirname(mine))))
  await yes(h, copy.id)
  expect(fs.readFileSync(path.join(mine, 'uploads/agent-report.md'), 'utf8')).toBe('report')
  expect(fs.existsSync(path.join(mine, '.next'))).toBe(false)
  expect(fs.existsSync(path.join(mine, 'node_modules'))).toBe(false)
  const record = JSON.parse(fs.readFileSync(path.join(mine, '../record.json'), 'utf8')) as object
  expect(record).toMatchObject({ from: copy.root, source: h.at.at.own, branch: copy.branch })
})

test('many places are told by the first of them and how much more there is', async () => {
  const { h, copy, put } = await started()
  for (let n = 10; n < 30; n += 1) put(`f${n}/a.txt`)
  const { kept, more } = await h.copies.lost(copy.id)
  expect(kept.map(({ name }) => name)).toEqual(
    [10, 11, 12, 13, 14, 15, 16, 17].map((n) => `f${n}/a.txt`),
  )
  expect(more).toEqual({ places: 12, files: 12 })
})

test('what Git doesn’t tell of is kept too: hidden changes, and commits that no name leads to (BUG NEW GG-23)', async () => {
  const { h, copy, mine } = await started()
  const at = copy.root
  const lost = commitIn(at, 'gone.txt', 'only in the log of Git')
  inCopy(at, 'reset', '-q', '--hard', 'HEAD~1')
  fs.writeFileSync(path.join(at, 'a.txt'), 'hidden change')
  inCopy(at, 'update-index', '--skip-worktree', 'a.txt')
  await yes(h, copy.id)
  expect(fs.readFileSync(path.join(mine, 'a.txt'), 'utf8')).toBe('hidden change')
  expect(inCopy(mine, 'show', `${lost}:gone.txt`)).toBe('only in the log of Git')
})

test('a copy that was half removed is never called merged, and what is left is kept (BUG NEW GG-23)', async () => {
  const { h, copy, put, mine } = await started()
  put('uploads/a.txt')
  h.store.removing(copy.id)
  fs.rmSync(path.join(copy.root, '.git'), { recursive: true })
  expect((await h.copies.lost(copy.id)).lost).toMatch(/Score couldn’t look for work in it/)
  await h.copies.remove(copy.id)
  expect(fs.existsSync(path.join(mine, 'uploads/a.txt'))).toBe(true)
})

test.each(['EACCES', 'ENOSPC', 'EBUSY'])(
  'when it can’t be kept (%s), nothing is removed',
  async (code) => {
    const { h, copy, put, kept } = await started()
    put('uploads/a.txt')
    const before = everything(copy.root)
    const seen = (await h.copies.lost(copy.id)).seen
    failing('rename', code, (one) => one.endsWith(`/${copy.id}/copy`))
    expect(await refusal(h.copies.remove(copy.id, { evenWork: seen }))).toMatch(/couldn’t keep .*so nothing was removed/) // prettier-ignore
    expect(everything(copy.root)).toEqual(before)
    expect(fs.readdirSync(kept)).toEqual([])
    expect(await h.copies.list()).toHaveLength(1)
  },
)

test('a copy over the bound stays, and the dialog says so before the press', async () => {
  const { h, copy, put } = await started(0, copies({ keepMax: 3_000_000 }))
  put('package.json', '{}')
  put('node_modules/big.bin', 'x'.repeat(4_000_000))
  expect((await h.copies.lost(copy.id)).stays).toBeNull()
  put('uploads/big.bin', 'x'.repeat(4_000_000))
  const told = await h.copies.lost(copy.id)
  expect(told.stays).toMatch(/more than Score keeps aside/)
  expect(await refusal(h.copies.remove(copy.id, { evenWork: told.seen }))).toMatch(/more than Score keeps aside/) // prettier-ignore
  expect(fs.existsSync(path.join(copy.root, 'node_modules/big.bin'))).toBe(true)
  expect((await h.copies.list())[0]).toMatchObject({ state: 'ready' })
})

test('after 30 days it goes, and only what the record names', async () => {
  const { h, copy, put, kept, mine } = await started()
  put('uploads/a.txt')
  await yes(h, copy.id)
  // As one that somebody else put there, with a record that names another folder.
  const other = path.join(kept, '00000000-0000-4000-8000-000000000009')
  fs.cpSync(path.dirname(mine), other, { recursive: true })
  const broken = path.join(kept, '00000000-0000-4000-8000-000000000008')
  fs.mkdirSync(path.join(broken, 'copy'), { recursive: true })
  fs.writeFileSync(path.join(broken, 'record.json'), '{"from":')
  fs.mkdirSync(path.join(kept, 'my own folder'))
  const later = (days: number) => () => h.at.clock.now() + days * DAY
  for (let day = 1; day <= 29; day += 1) await h.server({ clock: later(day) }).ready
  expect(fs.existsSync(mine)).toBe(true)
  await h.server({ clock: later(30) }).ready
  expect(fs.existsSync(path.dirname(mine))).toBe(false)
  expect(fs.existsSync(path.join(other, 'copy/uploads/a.txt'))).toBe(true)
  expect(fs.readdirSync(kept).sort()).toEqual([path.basename(broken), path.basename(other), 'my own folder']) // prettier-ignore
})

test('a clock that was wrong, or that jumps, lets nothing go early (BUG NEW GG-29)', async () => {
  const now = { ms: 0 }
  const { h, copy, put, mine } = await started(0, copies({ clock: () => now.ms }))
  put('uploads/a.txt')
  await yes(h, copy.id)
  const at = async (day: number) => {
    now.ms = day * DAY
    await h.server({ clock: () => now.ms }).ready
    return fs.existsSync(mine)
  }
  // Removed in 1970; then the clock is set, set wrong, and set back.
  for (const day of [20_000, 20_001, 90_000, 20_002, 20_003]) expect(await at(day)).toBe(true)
  for (let day = 20_004; day < 20_028; day += 1) expect(await at(day)).toBe(true)
  await at(20_040)
  expect(await at(20_041)).toBe(false)
})

test.runIf(isFar)('on another disk it is copied whole before anything goes', async () => {
  const home = far()
  const { h, copy, put } = await started(1, copies({ home }))
  put('uploads/a.txt')
  put('uploads/run.sh')
  fs.chmodSync(path.join(copy.root, 'uploads/run.sh'), 0o755)
  fs.symlinkSync('/nowhere', path.join(copy.root, 'uploads/link'))
  fs.mkdirSync(path.join(copy.root, 'uploads/shut'))
  fs.writeFileSync(path.join(copy.root, 'uploads/shut/b'), 'b')
  fs.chmodSync(path.join(copy.root, 'uploads/shut/b'), 0)
  fs.chmodSync(path.join(copy.root, 'uploads/shut'), 0)
  const seen = (await h.copies.lost(copy.id)).seen
  const undo = failing('open', 'ENOSPC', (one) => one.endsWith('/run.sh'))
  expect(await refusal(h.copies.remove(copy.id, { evenWork: seen }))).toMatch(/nothing was removed/)
  expect(fs.readdirSync(path.join(home, 'removed-copies'))).toEqual([])
  expect(fs.readlinkSync(path.join(copy.root, 'uploads/link'))).toBe('/nowhere')
  undo()
  await yes(h, copy.id)
  expect(fs.readdirSync(h.place)).toEqual([])
  const at = path.join(home, 'removed-copies', copy.id, 'copy', copy.id)
  expect(fs.readFileSync(path.join(at, 'uploads/a.txt'), 'utf8')).toBe('x')
  expect(fs.statSync(path.join(at, 'uploads/run.sh')).mode & 0o777).toBe(0o755)
  expect(fs.readlinkSync(path.join(at, 'uploads/link'))).toBe('/nowhere')
  expect(fs.statSync(path.join(at, 'uploads/shut/b')).mode & 0o777).toBe(0)
  expect(inCopy(at, 'log', '--oneline').trim()).not.toBe('')
  expect(h.errors).toHaveLength(1)
})

test.runIf(isFar)(
  'a removal that was cut off after all was kept goes on, and keeps nothing twice',
  async () => {
    const home = far()
    const { h, copy, put } = await started(0, copies({ home }))
    put('uploads/a.txt')
    const undo = failing('rmdir', 'EBUSY', (one) => one.endsWith(`/${copy.id}`))
    expect(await refusal(yes(h, copy.id))).toMatch(/couldn’t remove all of this copy/)
    undo()
    expect(fs.existsSync(path.join(copy.root, 'uploads/a.txt'))).toBe(false)
    const at = path.join(home, 'removed-copies', copy.id, 'copy')
    const kept = everything(at)
    expect(kept['uploads/a.txt']).toBeDefined()
    await h.server().ready
    expect([await h.copies.list(), fs.readdirSync(h.place)]).toEqual([[], []])
    expect(everything(at)).toEqual(kept)
  },
)

/** A goal that begins in the copy of the goal before. */
function placed() {
  const all = copies()
  const { at, policy } = all
  const own = path.join(path.dirname(at.at.own), 'team', 'own')
  fs.mkdirSync(path.dirname(own))
  fs.renameSync(at.at.own, own)
  at.at.team.set('builder', { cwd: own, engine: 'score', asked: 0 })
  at.at.db.sqlite.prepare('UPDATE coding_agents SET workspace = ?').run(own)
  const git = createCopyGit({ sandbox: at.box, rows: NO_ROWS, sleep: async () => {}, home: at.home }) // prettier-ignore
  const place = createGoalPlace({
    ...{ copies: all.copies, store: all.store, git, spawn: makeCheckSpawner(policy) },
    refused: () => null,
  })
  return { ...all, place, own, kept: path.join(at.home, 'removed-copies') }
}
test('the next goal keeps what was changed in files that came along, and says where (BUG NEW GG-22)', async () => {
  const { place, own, kept } = placed()
  const above = path.join(path.dirname(own), 'CLAUDE.md')
  fs.writeFileSync(above, 'Rules from above')
  fs.appendFileSync(path.join(own, '.git/info/exclude'), 'CLAUDE.local.md\nAGENTS.override.md\n')
  fs.writeFileSync(path.join(own, 'CLAUDE.local.md'), 'As it came along')
  const one = await place.make(CHAT, ['CLAUDE.local.md', above])
  const before = [{ root: one.root!, brought: one.brought ?? [] }]
  const same = await place.make(CHAT, ['CLAUDE.local.md', above], { before })
  expect(same.note ?? '').not.toContain('kept')
  expect(fs.existsSync(kept)).toBe(false)

  fs.writeFileSync(path.join(one.root!, 'CLAUDE.local.md'), 'What the agent wrote')
  fs.writeFileSync(path.join(one.root!, '../CLAUDE.md'), 'Above, and what the agent wrote')
  fs.writeFileSync(path.join(one.root!, '../notes.md'), 'Beside the copy')
  const brought = [{ root: same.root!, brought: same.brought ?? [] }]
  const next = await place.make(CHAT, ['CLAUDE.local.md'], { before: brought })
  const [id] = fs.readdirSync(kept)
  expect(next.note).toMatch(/3 files .* kept for 30 days in .*removed-copies/)
  const at = path.join(kept, id!, 'copy')
  expect(fs.readFileSync(path.join(at, 'in the copy/CLAUDE.local.md'), 'utf8')).toBe('What the agent wrote') // prettier-ignore
  expect(fs.readFileSync(path.join(at, 'above the copy/CLAUDE.md'), 'utf8')).toBe('Above, and what the agent wrote') // prettier-ignore
  expect(fs.readFileSync(path.join(at, 'above the copy/notes.md'), 'utf8')).toBe('Beside the copy')
  expect(fs.readFileSync(path.join(next.root!, 'CLAUDE.local.md'), 'utf8')).toBe('As it came along')
})
test.each([
  ['--assume-unchanged', 'main'],
  ['--skip-worktree', 'main'],
  ['--assume-unchanged', 'the agent’s branch'],
  ['--skip-worktree', 'the agent’s branch'],
])(
  'the next goal keeps an edit that Git was told to overlook (%s, changed on %s too) (BUG NEW GG-26)',
  async (flag, where) => {
    const { place, own } = placed()
    const one = await place.make(CHAT, [])
    const [root, file] = [one.root!, path.join(one.root!, 'a.txt')]
    if (where === 'main') {
      fs.writeFileSync(path.join(own, 'a.txt'), 'New in the project')
      gitIn(own, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qam', 'More']) // prettier-ignore
    } else commitIn(root, 'a.txt', 'New on the branch')
    const wanted = where === 'main' ? 'New in the project' : gitIn(own, ['show', 'HEAD:a.txt'])
    fs.writeFileSync(file, 'Only here')
    inCopy(root, 'update-index', flag, 'a.txt')
    const next = await place.make(CHAT, [])
    expect(next.root).toBe(root)
    expect(fs.readFileSync(file, 'utf8')).toBe(wanted)
    const [kept] = inCopy(root, 'log', '--all', '--format=%H', '--grep=What was open before').trim().split('\n') // prettier-ignore
    expect(inCopy(root, 'show', `${kept}:a.txt`)).toBe('Only here')
    expect(next.note).toMatch(/branch/)
  },
)
test('when those can’t be kept, the goal doesn’t begin and they stay', async () => {
  const { place, own } = placed()
  fs.appendFileSync(path.join(own, '.git/info/exclude'), 'CLAUDE.local.md\n')
  fs.writeFileSync(path.join(own, 'CLAUDE.local.md'), 'As it came along')
  const one = await place.make(CHAT, ['CLAUDE.local.md'])
  fs.writeFileSync(path.join(one.root!, 'CLAUDE.local.md'), 'What the agent wrote')
  failing('mkdir', 'ENOSPC', (at) => at.includes('removed-copies'))
  const before = [{ root: one.root!, brought: one.brought ?? [] }]
  expect(await refusal(place.make(CHAT, [], { before }))).toMatch(/couldn’t keep/)
  expect(fs.readFileSync(path.join(one.root!, 'CLAUDE.local.md'), 'utf8')).toBe('What the agent wrote') // prettier-ignore
})

const folder = fc.constantFrom('', 'uploads/', 'src/', '.cache/', '.next/deep/', 'node_modules/a/', 'src/node_modules/', 'target/', 'dist/', '.mypy_cache/') // prettier-ignore
const file = fc.record({
  folder,
  name: fc.constantFrom('a.txt', 'b.env', 'c d.sqlite', 'a.pyc', 'é', '-x'),
  text: fc.string({ maxLength: 12 }),
  how: fc.constantFrom('open', 'committed', 'staged', 'hidden', 'link', 'reset', 'stash', 'above'),
})
test.each(isFar ? ['the same disk', 'another disk'] : ['the same disk'])(
  'PROPERTY: every byte but those of known packages and caches is still there after Remove, on %s',
  async (where) => {
    const home = where === 'another disk' ? far() : null
    await fc.assert(
      fc.asyncProperty(
        fc.array(file, { maxLength: 9 }),
        fc.boolean(),
        async (files, isManifest) => {
          fs.rmSync(dir, { recursive: true, force: true })
          fs.mkdirSync(dir)
          if (home) for (const one of fs.readdirSync(home)) fs.rmSync(path.join(home, one), { recursive: true, force: true }) // prettier-ignore
          const { h, copy, put } = await started(1, copies(home ? { home } : {}, world(newPlace())))
          put('.git/info/exclude', '.next/\n.cache/\n*.pyc\n')
          if (isManifest) put('package.json', '{}')
          for (const { folder: at, name, text, how } of files) {
            const rel = at + name
            try {
              if (how === 'above') fs.writeFileSync(path.join(copy.root, '..', name), text)
              else if (how === 'link') {
                put(`${at}x`)
                fs.symlinkSync(text || 'x', path.join(copy.root, rel))
              } else put(rel, text)
              if (['open', 'link', 'above'].includes(how)) continue
              inCopy(copy.root, 'add', '-f', '--', rel)
              if (how === 'staged') continue
              if (how === 'stash') inCopy(copy.root, 'stash', '-q')
              else inCopy(copy.root, 'commit', '-qm', 'x')
              if (how === 'reset') inCopy(copy.root, 'reset', '-q', '--hard', 'HEAD~1')
              if (how === 'hidden') {
                inCopy(copy.root, 'update-index', '--assume-unchanged', '--', rel)
                put(rel, `${text} hidden`)
              }
            } catch {
              // A name that is taken by something else, or nothing to commit.
            }
          }
          const top = path.join(copy.root, '..')
          const { seen, stays } = await h.copies.lost(copy.id)
          expect(stays).toBeNull()
          const before = everything(top)
          await h.copies.remove(copy.id, { evenWork: seen })
          expect(fs.existsSync(top)).toBe(false)
          const after = everything(path.join(home ?? h.at.home, 'removed-copies', copy.id, 'copy'))
          const isKnown = (name: string) =>
            /^[^/]+\/(?!\.git(?:\/|$))(?:.*\/)?(?:\.cache|\.next|node_modules)(?:\/|$)/.test(name)
          for (const [name, what] of Object.entries(before))
            if (!isKnown(name)) expect([name, after[name]]).toEqual([name, what])
          for (const [name, what] of Object.entries(after)) expect(before[name], name).toBe(what)
          // Packages without anything that says how to make them again aren't known ones.
          if (!isManifest)
            for (const name of Object.keys(before))
              if (/^[^/]+\/node_modules\//.test(name)) expect(after).toHaveProperty([name])
          expect(h.errors).toEqual([])
        },
      ),
      { numRuns: 25 },
    )
  },
  300_000,
)
