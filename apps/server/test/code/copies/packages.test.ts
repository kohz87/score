import fc from 'fast-check'
import fs from 'node:fs'
import path from 'node:path'
import { expect, test, vi } from 'vitest'
import { createCopyGit } from '../../../src/code/copies/copy-git.ts'
import { createGoalPlace } from '../../../src/code/copies/goal-place.ts'
import { linkInCopy } from '../../../src/code/copies/package-links.ts'
import { makeCheckSpawner } from '../../../src/runtimes/check/spawn-check.ts'
import { realDisk } from '../../../src/runtimes/score/sandbox/disk-guard.ts'
import { NO_ROWS } from '../git/helpers.ts'
import { CHAT, copies, everything, inCopy } from './helpers.ts'

// Decision 253: the installed packages of a project come into a goal's copy as files of its own, with real Git.

vi.setConfig({ testTimeout: 60_000 })

const GB = 1024 ** 3
function placed(free = 2 ** 50) {
  const all = copies({ disk: { ...realDisk, free: async () => free } })
  const { at, policy, store } = all
  const git = createCopyGit({ sandbox: at.box, rows: NO_ROWS, sleep: async () => {}, home: at.home }) // prettier-ignore
  const place = createGoalPlace({ ...{ copies: all.copies, store, git }, spawn: makeCheckSpawner(policy), refused: () => null }) // prettier-ignore
  const own = at.at.own
  const commit = (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files)) at.put(name, text)
    at.run('add', '-f', ...Object.keys(files))
    at.run('commit', '-qm', 'Files')
  }
  return { ...all, place, own, commit }
}
const calm = () => ({ signal: new AbortController().signal, progress: () => undefined })
/** A package file and a lock file in Git, and packages that Git ignores. */
function installed(free?: number) {
  const all = placed(free)
  all.commit({ 'package.json': '{}', 'package-lock.json': 'one' })
  all.at.put('node_modules/left/index.js', 'left')
  return all
}
const stageOf = (root: string) => path.join(root, '.git/score-packages')

test('every file is one of its own, links stay inside, and Git sees nothing of it', async () => {
  const { place, own, at, commit, copies: them } = installed()
  commit({ 'apps/web/package.json': '{"name":"web"}' })
  at.put('apps/web/node_modules/right/index.js', 'right')
  at.put('node_modules/.cache/tool/made', 'x')
  const mine = path.join(own, 'node_modules')
  // As a store does it: the same file under two names.
  const stored = path.join(path.dirname(own), 'stored.js')
  fs.writeFileSync(stored, 'stored', { mode: 0o755 })
  fs.linkSync(stored, path.join(mine, 'left/stored.js'))
  fs.symlinkSync('../apps/web', path.join(mine, 'web'))
  fs.symlinkSync(path.join(mine, 'left'), path.join(mine, 'whole'))
  fs.symlinkSync(stored, path.join(mine, 'out'))
  fs.symlinkSync('../../stored.js', path.join(mine, 'up'))
  fs.mkdirSync(path.join(mine, '.bin'))
  fs.writeFileSync(path.join(mine, '.bin/left'), `exec ${mine}/left/index.js\n`, { mode: 0o755 })
  const before = everything(own)

  const made = await place.make(CHAT, [])
  const root = made.root!
  const told: number[][] = []
  const said = await place.packages!(made, { ...calm(), progress: (...now) => told.push(now) })
  expect(said).toBe('Installed packages: 1 MB, copied once. Without 2 links to other folders of yours.') // prettier-ignore
  expect(told[0]![0]).toBe(0)
  expect(told.at(-1)![0]).toBe(told.at(-1)![1])

  const there = path.join(root, 'node_modules')
  expect(fs.readdirSync(there).sort()).toEqual(['.bin', 'left', 'web', 'whole'])
  expect(fs.readlinkSync(path.join(there, 'whole'))).toBe('left')
  expect(fs.realpathSync(path.join(there, 'web'))).toBe(path.join(root, 'apps/web'))
  expect(fs.readFileSync(path.join(there, '.bin/left'), 'utf8')).toBe(`exec ${there}/left/index.js\n`) // prettier-ignore
  expect(fs.statSync(path.join(there, '.bin/left')).mode & 0o777).toBe(0o755)
  expect(fs.readFileSync(path.join(root, 'apps/web/node_modules/right/index.js'), 'utf8')).toBe('right') // prettier-ignore
  const copied = path.join(there, 'left/stored.js')
  expect([fs.statSync(copied).ino === fs.statSync(stored).ino, fs.statSync(copied).nlink]).toEqual([false, 1]) // prettier-ignore
  fs.writeFileSync(copied, 'changed by an agent')

  // Not a change, also when the project's own rule goes.
  fs.writeFileSync(path.join(root, '.gitignore'), '')
  expect((await place.save(CHAT, made, 'Round 1')).files.map((file) => file.path)).toEqual(['.gitignore']) // prettier-ignore
  expect(inCopy(root, 'status', '--porcelain')).toBe('')
  expect(everything(own)).toEqual(before)
  expect(fs.existsSync(stageOf(root))).toBe(false)

  // They count in what the copy takes, and go with it.
  const [shown] = await them.list()
  expect(shown!.size).toBeGreaterThan(await realDisk.size(there, calm().signal))
  await them.remove(shown!.id, { evenWork: true })
  expect(fs.existsSync(root)).toBe(false)
  expect(everything(own)).toEqual(before)
})

test('the chat’s next goal keeps the packages that its copy has', async () => {
  const { place } = installed()
  const made = await place.make(CHAT, [])
  await place.packages!(made, calm())
  const file = path.join(made.root!, 'node_modules/left/index.js')
  fs.writeFileSync(file, 'newer')
  const next = await place.make(CHAT, [])
  expect(next.root).toBe(made.root)
  expect(await place.packages!(next, calm())).toBeNull()
  expect(fs.readFileSync(file, 'utf8')).toBe('newer')
  expect((await place.look(CHAT)).notes.join()).not.toContain('Installed packages')
})

type Case = [string | null, (all: ReturnType<typeof installed>) => void, number?]
const drop = (own: string) => fs.rmSync(path.join(own, 'node_modules'), { recursive: true })
test.each<Case>([
  ['isn’t the one', ({ at }) => at.put('package-lock.json', 'two')],
  ['isn’t the one', ({ at }) => at.put('package.json', '{"name":"other"}')],
  ['isn’t the one', ({ at }) => at.put('yarn.lock', 'also')],
  // As large as it says it is, though nothing is on the disk yet.
  ['at most 4.0 GB', ({ own }) => fs.truncateSync(path.join(own, 'node_modules/left/index.js'), 4 * GB + 1)], // prettier-ignore
  ['less than 10.0 GB', () => undefined, 10 * GB],
  ['has no installed', ({ own }) => drop(own)],
  // Git doesn't ignore it: it is work of the person, and not packages.
  ['has no installed', ({ commit }) => commit({ '.gitignore': '*.env\nuploads/\n*.sqlite\n' })],
  [
    null,
    ({ at, own }) => {
      at.run('rm', '-q', 'package.json', 'package-lock.json')
      at.run('commit', '-qm', 'No packages')
      drop(own)
    },
  ],
])('packages that can’t come: %s', async (why, change, free) => {
  const all = installed(free)
  change(all)
  const made = await all.place.make(CHAT, [])
  const said = await all.place.packages!(made, calm())
  if (why === null) expect(said).toBeNull()
  else expect(said).toMatch(new RegExp(`^No installed packages: .*${why}`))
  expect(fs.existsSync(path.join(made.root!, 'node_modules'))).toBe(false)
  expect(fs.existsSync(stageOf(made.root!))).toBe(false)
})

test('ended in the middle nothing of it stays, and what a dead server left goes', async () => {
  const { place, at } = installed()
  for (let n = 0; n < 80; n += 1) at.put(`node_modules/p${n}/index.js`, String(n))
  const made = await place.make(CHAT, [])
  const ending = new AbortController()
  const progress = (done: number) => void (done > 0 && ending.abort())
  await expect(place.packages!(made, { signal: ending.signal, progress })).rejects.toThrow()
  expect(fs.existsSync(stageOf(made.root!))).toBe(false)
  expect(fs.existsSync(path.join(made.root!, 'node_modules'))).toBe(false)

  fs.mkdirSync(path.join(stageOf(made.root!), '0/half'), { recursive: true })
  expect(await place.packages!(made, calm())).toContain('copied once')
  expect(fs.readdirSync(path.join(made.root!, 'node_modules'))).toHaveLength(81)
  expect(fs.existsSync(stageOf(made.root!))).toBe(false)
})

test('files with a sign-in stay out, wherever they lie among the packages', async () => {
  const { place, at, own } = installed()
  const names = ['.npmrc', '.yarnrc', '.yarnrc.yml', '.netrc', '.env', '.env.local', '.ENV']
  for (const name of names)
    for (const folder of ['', 'left/', 'left/deep/'])
      at.put(`node_modules/${folder}${name}`, 'made up')
  fs.symlinkSync('.npmrc', path.join(own, 'node_modules/left/deep/.env.link'))
  at.put('node_modules/left/env.js', 'x')
  const made = await place.make(CHAT, [])
  await place.packages!(made, calm())
  const there = fs.readdirSync(path.join(made.root!, 'node_modules'), { recursive: true })
  expect(there.sort()).toEqual(['left', 'left/deep', 'left/env.js', 'left/index.js'])
})

test('a file that can’t be read ends it, and nothing is written into a folder opened meanwhile', async () => {
  const { place, at, own } = installed()
  for (let n = 0; n < 32; n += 1) at.put(`node_modules/a/f${n}.js`, 'x'.repeat(200_000))
  fs.chmodSync(path.join(own, 'node_modules/a/f0.js'), 0)
  const elsewhere = path.join(path.dirname(own), 'elsewhere')
  fs.mkdirSync(elsewhere)
  const made = await place.make(CHAT, [])
  let isOver = false
  const others = Array.from({ length: 8 }, async () => {
    while (!isOver) {
      const held = await fs.promises.open(elsewhere, fs.constants.O_DIRECTORY)
      await new Promise((done) => setTimeout(done, 1))
      await held.close()
    }
  })
  for (let n = 0; n < 40; n += 1)
    await expect(place.packages!(made, calm())).rejects.toThrow('EACCES')
  isOver = true
  await Promise.all(others)
  expect(fs.readdirSync(elsewhere)).toEqual([])
  expect(fs.existsSync(stageOf(made.root!))).toBe(false)
})

test('when Score is stopped, the copying ends with it', async () => {
  const { place, copies: them } = installed()
  const made = await place.make(CHAT, [])
  let closed: Promise<void> | undefined
  const progress = () => void (closed ??= them.close())
  await expect(place.packages!(made, { ...calm(), progress })).rejects.toThrow()
  await closed
  expect(fs.existsSync(path.join(made.root!, 'node_modules'))).toBe(false)
})

test('nothing is written through a link that lies in the copy', async () => {
  const { place, own } = installed()
  const made = await place.make(CHAT, [])
  const elsewhere = path.join(path.dirname(own), 'elsewhere')
  fs.mkdirSync(elsewhere)
  fs.symlinkSync(elsewhere, path.join(made.root!, 'node_modules'))
  await place.packages!(made, calm())
  expect(fs.readdirSync(elsewhere)).toEqual([])
})

test('the lock files are one text: another one for a change in any folder, the same for everything else', async () => {
  const { place, commit } = installed()
  commit({ 'apps/web/yarn.lock': 'a' })
  const made = await place.make(CHAT, [])
  const first = await place.locks!(made)
  fs.writeFileSync(path.join(made.root!, 'package.json'), '{"scripts":{}}')
  expect(await place.locks!(made)).toBe(first)
  fs.writeFileSync(path.join(made.root!, 'apps/web/yarn.lock'), 'b')
  expect(await place.locks!(made)).not.toBe(first)
})

test('before Start the card says how much would come along', async () => {
  const { place, own } = installed()
  expect((await place.look(CHAT)).notes).toContain('Installed packages: 1 MB. Score copies them once, if the copy has the same lock file.') // prettier-ignore
  fs.truncateSync(path.join(own, 'node_modules/left/index.js'), 5 * GB)
  expect((await place.look(CHAT)).notes.join()).toContain('5.0 GB. Score copies at most 4.0 GB')
})

test('property: a link in the copy leads where it led in the project, and never out of the copy', () => {
  const name = fc.constantFrom('..', '.', 'a', 'node_modules', '.pnpm', '')
  const near = fc.array(name, { minLength: 1, maxLength: 7 }).map((names) => names.join('/'))
  const target = fc.oneof(
    near,
    near.map((one) => `/p/project/${one}`),
    near.map((one) => `/p/${one}`),
  )
  const at = fc.constantFrom('node_modules', 'node_modules/.pnpm/a', 'apps/web/node_modules')
  fc.assert(
    fc.property(target, at, (text, folder) => {
      const link = linkInCopy(text, folder, '/p/project')
      const led = path.resolve('/p/project', folder, text)
      if (link === null) {
        const isOut = path.relative('/p/project', led).startsWith('..')
        // Or nobody can tell: a ".." after a name.
        expect(isOut || /[^./][^/]*\/(?:.*\/)?\.\.|\.pnpm\/(?:.*\/)?\.\./.test(text)).toBe(true)
        return
      }
      expect(path.isAbsolute(link)).toBe(false)
      const leads = path.resolve('/c/copy', folder, link)
      expect(path.relative('/c/copy', leads)).toBe(path.relative('/p/project', led))
      expect(path.relative('/c/copy', leads).startsWith('..')).toBe(false)
    }),
    { numRuns: 500 },
  )
})
