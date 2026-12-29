import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { expect, test, vi } from 'vitest'
import { gitIn } from '../git/helpers.ts'
import { AGENT } from '../helpers.ts'
import { newFolder } from './helpers.ts'

// Decision 258: the first version is made in many steps, and before each of them the box or Score itself can be killed, or somebody
// else can be at work in the folder. Every one of these moments is tried: no byte that isn't Score's is ever lost, and the next try works.

vi.setConfig({ testTimeout: 600_000 })

/** What the test does in Score itself, before each step that changes the disk; the real functions are put back afterwards. */
const HOST = ['mkdir', 'rename', 'open', 'writeFile', 'cp', 'rm', 'rmdir', 'unlink'] as const
const BOX = ['mkdirSync', 'renameSync', 'linkSync', 'writeFileSync', 'openSync', 'rmSync', 'unlinkSync', 'copyFileSync'] // prettier-ignore

const GIT_ENV = { PATH: '/usr/bin:/bin', HOME: '/nowhere', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.com' } // prettier-ignore
/** Each as a text, so that the box's program can do it as well. In them: `real` files, `spawnSync`, `ROOT`, `COUNT`, `isBox`. */
const git = (...args: string[]) =>
  `spawnSync('git', ${JSON.stringify(args)}, { cwd: ROOT, env: ${JSON.stringify(GIT_ENV)} });`
const ACTS = {
  'the box is killed': 'if (isBox) process.kill(process.pid, "SIGKILL")',
  'Score is killed':
    'real.writeFileSync(COUNT + ".dead", ""); if (isBox) process.kill(process.pid, "SIGKILL")',
  'somebody runs git init and commits': [
    'real.writeFileSync(ROOT + "/theirs.txt", "theirs");',
    git('init', '-q', '-b', 'main'),
    git('add', 'theirs.txt'),
    // While Git's lock is held, theirs says so and does nothing.
    `const { status } = ${git('commit', '-q', '-m', 'Theirs')}`,
    'if (status === 0) real.writeFileSync(COUNT + ".committed", "")',
  ].join('\n'),
  'somebody makes an empty “.git”': 'try { real.mkdirSync(ROOT + "/.git") } catch {}',
  'somebody writes in the list': 'real.appendFileSync(ROOT + "/.gitignore", "their-line\\n")',
}
/** Counts a step and does `act` before the one with this number. */
const stepper = (step: number, act: string, count: string, root: string, isBox: boolean) => `
  const [ROOT, COUNT, isBox] = ${JSON.stringify([root, count, isBox])}
  let isActing = false
  const before = () => {
    if (isActing) return
    isActing = true
    const steps = Number(real.readFileSync(COUNT, 'utf8')) + 1
    real.writeFileSync(COUNT, String(steps))
    if (steps === ${step}) { ${act} }
    isActing = false
  }`
const inBox = (...of: [number, string, string, string]) => `{
  const fs = require('node:fs')
  const child = require('node:child_process')
  const { spawnSync } = child
  const real = { ...fs }
  ${stepper(...of, true)}
  for (const name of ${JSON.stringify(BOX)})
    fs[name] = (...args) => { before(); return real[name](...args) }
  child.spawnSync = (...args) => { before(); return spawnSync(...args) }
}
`
function inScore(...of: [number, string, string, string]): () => void {
  const make = new Function('real', 'spawnSync', `${stepper(...of, false)}; return before`)
  const before = make({ ...fs }, spawnSync) as () => void
  const isDead = () => fs.existsSync(`${of[2]}.dead`)
  const disk = fsp as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
  const real = { ...disk }
  for (const name of HOST)
    disk[name] = async (...args) => {
      // Only what this part of Score does, not what its other parts do with the database.
      if (!isDead()) before()
      if (isDead()) throw new Error('dead')
      return real[name]!(...args)
    }
  syncBuiltinESMExports()
  return () => {
    for (const name of HOST) disk[name] = real[name]!
    syncBuiltinESMExports()
  }
}

const KINDS = {
  'no Git, no list': () => undefined,
  'no Git, a list': ({ put }: Folder) => put('.gitignore', 'mine/'),
  'an empty “.git”': ({ root }: Folder) => fs.mkdirSync(path.join(root, '.git')),
  'Git without a version': ({ put, root }: Folder) => {
    put('.gitignore', 'mine/')
    gitIn(root, ['init', '-q', '-b', 'main'])
    gitIn(root, ['add', 'a.ts', '.gitignore'])
  },
}
type Folder = ReturnType<typeof newFolder>

const cases = Object.keys(KINDS)
  .flatMap((kind) => Object.keys(ACTS).map((act) => [kind, act] as const))
  .filter(([kind, act]) => !(kind.startsWith('Git ') && act.includes('empty')))
test.each(cases)('%s: %s, at any moment', async (kind, act) => {
  const folder = newFolder()
  const { root, put, git, next, at } = folder
  const count = path.join(at.home, 'steps')
  let [steps, commits, setup] = [0, 0, folder.setup]
  // The one without any act says how many steps there are.
  for (let step = 0; step <= steps; step += 1) {
    folder.clear()
    put('a.ts', 'a')
    put('deep/b.ts', 'b')
    put('.env', 'A=1')
    KINDS[kind as keyof typeof KINDS](folder)
    const mine = kind.endsWith(' a list') || kind.startsWith('Git ') ? 'mine/' : ''
    const { seen } = await setup.look(AGENT)
    fs.writeFileSync(count, '0')
    fs.rmSync(`${count}.dead`, { force: true })
    const how = [step, ACTS[act as keyof typeof ACTS], count, root] as const
    next.prelude = inBox(...how)
    next.isDead = () => fs.existsSync(`${count}.dead`)
    const putBack = inScore(...how)
    const why = `${kind}, ${act}, step ${step}`
    await setup.setUp(AGENT, seen).catch(() => undefined)
    putBack()
    next.prelude = null
    if (next.isDead()) {
      next.isDead = () => false
      setup = folder.again()
      await setup.close()
      setup = folder.again()
    }
    const came = Number(fs.readFileSync(count, 'utf8'))
    steps = Math.max(steps, came)
    // Nothing of Score's own is left anywhere, nor a lock of Git's.
    const left = [root, path.join(root, '.git'), path.join(at.home, '.score/code/first'), path.join(at.home, 'workspaces/_first')].flatMap((one) => (fs.existsSync(one) ? fs.readdirSync(one) : [])) // prettier-ignore
    expect(
      left.filter((one) => /score|lock|^[0-9a-f-]{36}$/.test(one)),
      why,
    ).toEqual([])

    if (fs.existsSync(`${count}.committed`)) {
      fs.rmSync(`${count}.committed`)
      commits += 1
      expect(git('log', '--all', '--format=%s'), why).toContain('Theirs')
      git('fsck', '--strict')
    }
    const state = await setup.stateOf(AGENT)
    if (state.state !== 'ready') {
      const done = await setup.setUp(AGENT, (await setup.look(AGENT)).seen)
      expect(done, why).toMatchObject({ state: 'set' })
    }
    // A repository with all that it should have: no file is missing, or shown as deleted.
    if (!act.includes('commits')) {
      expect(folder.saved().sort(), why).toEqual(['.gitignore', 'a.ts', 'deep/b.ts'])
      if (!act.includes('writes')) expect(git('status', '--porcelain'), why).toBe('')
    }
    const list = fs.existsSync(path.join(root, '.gitignore')) ? fs.readFileSync(path.join(root, '.gitignore'), 'utf8') : '' // prettier-ignore
    expect(list.startsWith(mine), why).toBe(true)
    if (act.includes('writes') && step > 0 && step <= came)
      expect(list, why).toContain('their-line\n')
    for (const [name, text] of [
      ['a.ts', 'a'],
      ['deep/b.ts', 'b'],
      ['.env', 'A=1'],
    ] as const)
      // prettier-ignore
      expect(fs.readFileSync(path.join(root, name), 'utf8'), why).toBe(text)
  }
  expect(steps).toBeGreaterThan(20)
  if (act.includes('commits')) expect(commits).toBeGreaterThan(10)
})
