import fs from 'node:fs'
import path from 'node:path'
import { expect, test, vi } from 'vitest'
import { FIRST_LIMITS } from '../../../src/code/git-setup/look-folder.ts'
import { gitIn, refusal } from '../git/helpers.ts'
import { AGENT, PROJECT, storeProject } from '../helpers.ts'
import { KEY, newFolder } from './helpers.ts'

// Decision 258: each kind of folder has one clear answer, and where Score can't set up Git nothing in the folder is touched.

vi.setConfig({ testTimeout: 60_000 })
type Folder = ReturnType<typeof newFolder>

test.each<[string, (folder: Folder) => void, RegExp]>([
  [
    'a part of a repository in another place',
    ({ root }) => fs.writeFileSync(path.join(root, '.git'), 'gitdir: /elsewhere'),
    /only a part of a Git repository/,
  ],
  [
    'a link in the place of Git',
    ({ root, at }) => fs.symlinkSync(at.outside, path.join(root, '.git')),
    /./,
  ],
  [
    'inside another repository',
    ({ at }) => gitIn(at.home, ['init', '-q']),
    /lies inside another Git repository, .*person, so it gets none/,
  ],
  ['a bare one', ({ root }) => gitIn(root, ['init', '-q', '--bare']), /inside of a Git repository/],
  ['no write access', ({ root }) => fs.chmodSync(root, 0o500), /isn’t allowed to write/],
  [
    'a branch of another name',
    ({ root }) => gitIn(root, ['init', '-q', '-b', 'trunk']),
    /its first branch is “trunk”/,
  ],
  [
    'a broken one',
    ({ root }) => fs.mkdirSync(path.join(root, '.git/objects'), { recursive: true }),
    /isn’t a whole Git/,
  ],
  [
    'only commits without a branch',
    ({ root, git }) => {
      gitIn(root, ['init', '-q', '-b', 'main'])
      git('commit', '-q', '--allow-empty', '-m', 'x')
      git('update-ref', 'refs/remotes/origin/main', 'HEAD')
      git('update-ref', '-d', 'refs/heads/main')
    },
    /no branch of its own yet/,
  ],
])('%s: it says why, and the press does nothing', async (_, make, why) => {
  const folder = newFolder()
  const { setup, root, box } = folder
  make(folder)
  try {
    const state = await setup.stateOf(AGENT)
    expect(state).toEqual({ state: 'cant', why: expect.stringMatching(why) })
    const words = `409 conflict: ${state.state === 'cant' && state.why}`
    expect(await refusal(setup.look(AGENT))).toBe(words)
    expect(await refusal(setup.setUp(AGENT, '0'.repeat(64)))).toBe(words)
    expect(box.requests).toEqual([])
  } finally {
    fs.chmodSync(root, 0o700)
  }
})

test.each([
  ['a commit', ['commit', '-q', '--allow-empty', '-m', 'x']],
  ['packed names', ['pack-refs', '--all']],
  ['no branch at the moment', ['checkout', '-q', '--detach']],
])('Git with %s is ready', async (_, args) => {
  const { setup, root, git } = newFolder()
  gitIn(root, ['init', '-q', '-b', 'main'])
  if (args[0] !== 'commit') git('commit', '-q', '--allow-empty', '-m', 'x')
  git(...args)
  expect(await setup.stateOf(AGENT)).toEqual({ state: 'ready' })
  expect(await refusal(setup.look(AGENT))).toBe(
    '409 conflict: Git is set up in this folder already.',
  )
})

test('the home folder and one that is gone are refused before anything is looked at', async () => {
  const { setup, at, box } = newFolder()
  storeProject(at.db, 'home', at.home)
  expect(await refusal(setup.look('project:home'))).toMatch(/^4\d\d /)
  fs.rmdirSync(at.site)
  expect(await refusal(setup.stateOf(PROJECT))).toMatch(/^4\d\d /)
  expect(box.requests).toEqual([])
})

test('without the sandbox it says so, but a folder with Git isn’t bothered', async () => {
  const { setup, at, root, git } = newFolder()
  at.docker.ready = false
  at.docker.reason = 'Docker isn’t running.'
  expect(await setup.stateOf(AGENT)).toMatchObject({ state: 'cant', why: expect.stringContaining('Docker') }) // prettier-ignore
  gitIn(root, ['init', '-q', '-b', 'main'])
  git('commit', '-q', '--allow-empty', '-m', 'x')
  expect(await setup.stateOf(AGENT)).toEqual({ state: 'ready' })
})

test.each([
  ['names', { names: 3 }, /more than 3 names/],
  ['files', { files: 3 }, /more than 3 files/],
  ['bytes', { bytes: 1024 * 1024 }, /more than 1 MB/],
  ['folders inside each other', { depth: 2 }, /more than 2 folders/],
  ['time', { ms: 0 }, /couldn’t look at all of it/],
])('too much in a folder ends at a limit with one sentence: %s', async (_, limit, words) => {
  const { setup, put, hasGit } = newFolder({ limits: { ...FIRST_LIMITS, ...limit } })
  for (const name of ['a', 'b', 'c', 'deep/er/d']) put(name, Buffer.alloc(400_000, 'x'))
  expect(await refusal(setup.look(AGENT))).toMatch(words)
  expect(hasGit()).toBe(false)
})

test('the limit while it is saved says that, and nothing is changed (BUG LW-g-22)', async () => {
  const limits = { ...FIRST_LIMITS }
  const { setup, put, root } = newFolder({ limits })
  put('a.ts')
  const { seen } = await setup.look(AGENT)
  limits.ms = 0
  expect(await refusal(setup.setUp(AGENT, seen))).toMatch(
    /Saving took too long, so nothing was changed/,
  )
  expect(fs.readdirSync(root)).toEqual(['a.ts'])
})

test('while a large folder is looked at, the server goes on', async () => {
  const { setup, put } = newFolder()
  for (let n = 0; n < 3000; n += 1) put(`d${n % 30}/f${n}.ts`, `export const x${n} = ${n}\n`)
  let [last, longest] = [performance.now(), 0]
  const timer = setInterval(() => {
    longest = Math.max(longest, performance.now() - last)
    last = performance.now()
  }, 5)
  await setup.look(AGENT)
  clearInterval(timer)
  expect(longest).toBeLessThan(200)
})

test('a list that is a link, or may hold a key, is refused with what to do', async () => {
  const { setup, put, root, at } = newFolder()
  put('.gitignore', `# ${KEY}\n`)
  expect(await refusal(setup.look(AGENT))).toMatch(/may hold a key/)
  fs.rmSync(path.join(root, '.gitignore'))
  fs.symlinkSync(path.join(at.outside, 'x'), path.join(root, '.gitignore'))
  expect(await refusal(setup.look(AGENT))).toMatch(/it isn’t a plain file/)
})

test('a folder that Score made gets it at once, by itself', async () => {
  const { setup, put, saved, errors } = newFolder({ isMade: async () => true })
  put('a.ts')
  put('.env')
  setup.begin(AGENT)
  await vi.waitFor(() => saved(), 20_000)
  await setup.close()
  expect(saved()).toEqual(['.gitignore', 'a.ts'])
  expect(await setup.stateOf(AGENT)).toEqual({ state: 'made' })
  expect(errors).toEqual([])
})

test('the person’s own folder never gets it by itself', async () => {
  const { setup, put, hasGit, box } = newFolder()
  put('a.ts')
  setup.begin(AGENT)
  await setup.close()
  expect(await setup.stateOf(AGENT)).toEqual({ state: 'none' })
  expect(hasGit()).toBe(false)
  expect(box.requests).toEqual([])
})

test('one that was made earlier gets it when its next goal asks; two questions at once make one commit', async () => {
  const { setup, put, git } = newFolder({ isMade: async () => true })
  put('a.ts')
  expect(await Promise.all([setup.stateOf(AGENT), setup.stateOf(AGENT)])).toEqual([{ state: 'made' }, { state: 'made' }]) // prettier-ignore
  expect(git('rev-list', '--count', 'HEAD').trim()).toBe('1')
})

test('a folder that Score made inside another repository gets none', async () => {
  const { setup, at, hasGit } = newFolder({ isMade: async () => true })
  gitIn(at.home, ['init', '-q'])
  expect(await setup.stateOf(AGENT)).toMatchObject({ state: 'cant' })
  expect(hasGit()).toBe(false)
})

test('a “.git” above with nothing in it is no repository, for Git and for Score', async () => {
  const { setup, at } = newFolder()
  fs.mkdirSync(path.join(at.home, '.git'))
  expect(await setup.stateOf(AGENT)).toEqual({ state: 'none' })
})
