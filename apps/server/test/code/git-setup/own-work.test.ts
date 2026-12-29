import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { createOwnWorks } from '../../../src/code/git-setup/own-work.ts'
import { gitIn, refusal } from '../git/helpers.ts'
import { AGENT } from '../helpers.ts'
import { newFolder } from './helpers.ts'

// Decision 258: what Score makes on the way to a first version is its own by a record, never by a name, and two Scores in one folder
// don't touch each other's (BUGS LW-g-11 and LW-g-12).

vi.setConfig({ testTimeout: 120_000 })

test.each(['score-', '.score-', '.git-score-'])(
  'a folder of the person’s with a name like Score’s own keeps all that is in it, and is saved: %s (BUG LW-g-11)',
  async (begin) => {
    const { put, press, saved, root, setup } = newFolder()
    const name = `${begin}${'ab12'.repeat(8)}/results.csv`
    put('a.ts')
    put(name, 'my only copy')
    expect((await setup.look(AGENT)).names).toContain(name)
    expect(await press()).toMatchObject({ state: 'set' })
    expect(fs.readFileSync(path.join(root, name), 'utf8')).toBe('my only copy')
    expect(saved()).toContain(name)
  },
)

const WAITS = [[0, 0], [0, 10], [0, 30], [0, 60], [0, 90], [0, 15, 40, 80, 120], [0, 0, 0]] // prettier-ignore
const cases = ['no Git', 'Git without a version'].flatMap((kind) =>
  WAITS.map((waits) => [kind, waits] as const),
)
test.each(cases)(
  'several Scores at once, %s, after %j ms: one whole first version, and “set” only where it stands (BUG LW-g-12)',
  async (kind, waits) => {
    const folder = newFolder()
    const { put, root, git, saved, setup } = folder
    for (let n = 0; n < 200; n += 1) put(`d/f${n}`, 'x'.repeat(5000) + n)
    put('.env', 'A=1')
    if (kind !== 'no Git') gitIn(root, ['init', '-q', '-b', 'main'])
    const { seen } = await setup.look(AGENT)
    const answers = await Promise.all(
      waits.map(async (ms, n) => {
        await new Promise((resolve) => setTimeout(resolve, ms))
        const asked = folder.otherScore(`score-${n}`).setUp(AGENT, seen)
        return asked.then(({ state }) => state, () => refusal(asked)) // prettier-ignore
      }),
    )
    const why = JSON.stringify(answers)
    // One did it. The others say that it is there, that Git is busy, or what changed: never that something may be half done.
    expect(
      answers.filter((one) => one === 'set'),
      why,
    ).toHaveLength(1)
    for (const one of answers) expect(one, why).toMatch(/^(?:set|changed|409 )/)
    expect(git('log', '--all', '--format=%s').trim(), why).toBe('First version, saved by Score')
    expect(saved(), why).toHaveLength(201)
    expect(git('status', '--porcelain')).toBe('')
    expect(fs.readdirSync(root).sort()).toEqual(['.env', '.git', '.gitignore', 'd'])
    expect(fs.readdirSync(path.join(root, '.git')).filter((one) => /score|lock/.test(one))).toEqual([]) // prettier-ignore
  },
)
test('only what a record names, with the same number on the same disk, is taken away (BUG LW-g-11)', async () => {
  const { at, root, put } = newFolder()
  const home = path.join(at.home, 'data')
  const errors: unknown[] = []
  const works = createOwnWorks(home, (error) => void errors.push(error))
  const mine = path.join(root, '.git-score-x')
  /** As a run left it that was killed. */
  const leave = (id: string, record: unknown) => {
    fs.mkdirSync(path.join(home, 'code/first', id, 'work'), { recursive: true })
    fs.writeFileSync(path.join(home, 'code/first', id, 'place.json'), JSON.stringify(record))
  }
  put('.git-score-x/results.csv', 'my only copy')
  const { dev, ino } = fs.statSync(mine, { bigint: true })
  leave('a', [{ path: mine }])
  leave('b', [{ path: mine, is: { dev: String(dev), ino: String(ino + 1n) } }])
  leave('c', [{ path: mine, is: { dev: String(dev + 1n), ino: String(ino) } }])
  leave('d', [{ path: `${mine}/results.csv`, is: { dev: String(dev), ino: String(ino) } }])
  await works.clear()
  expect(fs.readFileSync(path.join(mine, 'results.csv'), 'utf8')).toBe('my only copy')
  expect(fs.readdirSync(path.join(home, 'code/first'))).toEqual([])
  leave('e', [
    { path: path.join(root, 'none') },
    { path: mine, is: { dev: String(dev), ino: String(ino) } },
  ])
  await works.clear()
  expect(fs.existsSync(mine)).toBe(false)
})

/** As when the disk is full, or won't let go of something. */
function failing(name: 'writeFile' | 'rm', code: string, isIt: (at: string) => boolean): void {
  const real = fsp[name] as (...args: unknown[]) => Promise<unknown>
  const put = (to: unknown) => {
    Object.assign(fsp, { [name]: to })
    syncBuiltinESMExports()
  }
  onTestFinished(() => put(real))
  put((at: string, ...rest: unknown[]) =>
    isIt(String(at)) ? Promise.reject(Object.assign(new Error(code), { code })) : real(at, ...rest),
  )
}

test.each(['ENOSPC', 'EIO', 'EACCES', 'ENOENT'])(
  'a text that Score can’t keep (%s) stops all of it, and is never taken for a file that is gone or can’t be read (BUG LW-g-18)',
  async (code) => {
    let isMade = true
    const { put, setup, hasGit, root, at, press } = newFolder({ isMade: async () => isMade })
    for (const name of ['a.ts', 'b.ts', 'c.ts']) put(name)
    failing('writeFile', code, (one) => one.endsWith('/texts/1'))
    const why = expect.stringMatching(/No Git was set up/)
    expect(await setup.stateOf(AGENT)).toEqual({ state: 'cant', why })
    isMade = false
    expect(await refusal(press())).toMatch(code === 'ENOSPC' ? /disk is full/ : /couldn’t write/)
    expect(hasGit()).toBe(false)
    expect(fs.readdirSync(root)).toEqual(['a.ts', 'b.ts', 'c.ts'])
    expect(fs.readdirSync(path.join(at.home, '.score/code/first'))).toEqual([])
  },
)

test('a leftover that is broken or can’t be taken away is kept and noted, and holds nothing else up (BUG LW-g-19)', async () => {
  const { at, put, press, errors, root } = newFolder()
  const first = path.join(at.home, '.score/code/first')
  const leave = (id: string, record: string) => {
    fs.mkdirSync(path.join(first, id, 'work'), { recursive: true })
    fs.writeFileSync(path.join(first, id, 'place.json'), record)
  }
  const stuck = path.join(at.home, 'stuck')
  fs.mkdirSync(stuck)
  const { dev, ino } = fs.statSync(stuck, { bigint: true })
  leave('a', '{"path":')
  leave('b', '{}')
  leave('c', JSON.stringify([{ path: stuck, is: { dev: String(dev), ino: String(ino) } }]))
  leave('d', JSON.stringify([{ path: path.join(root, 'none') }]))
  failing('rm', 'EBUSY', (one) => one === stuck)
  put('a.ts')
  expect(await press()).toMatchObject({ state: 'set' })
  expect(fs.readdirSync(first).sort()).toEqual(['a', 'b', 'c'])
  expect(fs.existsSync(path.join(first, 'c/place.json'))).toBe(true)
  expect(errors.length).toBeGreaterThanOrEqual(3)
})

test('a set-up that worked says so, also when its own folder can’t be taken away (BUG LW-g-19)', async () => {
  const { at, put, press, errors, saved } = newFolder()
  put('a.ts')
  failing('rm', 'EBUSY', (one) => one.startsWith(path.join(at.home, 'workspaces/_first')))
  expect(await press()).toMatchObject({ state: 'set' })
  expect(saved()).toEqual(['.gitignore', 'a.ts'])
  expect(errors).not.toEqual([])
})

test('what is under way is never taken for a leftover, also not by a second part of the same Score (BUG LW-g-12)', async () => {
  const { at, root } = newFolder()
  const home = path.join(at.home, 'data')
  const never = (error: unknown) => {
    throw error
  }
  const [one, other] = [createOwnWorks(home, never), createOwnWorks(home, never)]
  const work = await one.begin()
  const places = ['x', 'y'].map((name) => path.join(root, name))
  for (const place of places) await work.makeAt(place)
  await other.clear()
  expect(places.map((place) => fs.existsSync(place))).toEqual([true, true])
  await work.end()
  expect(places.map((place) => fs.existsSync(place))).toEqual([false, false])
  expect(fs.readdirSync(path.join(home, 'code/first'))).toEqual([])
})

/** Another disk than that of the temporary folders, where there is one. */
const FAR = '/dev/shm'
const isFar = fs.existsSync(FAR) && fs.statSync(FAR).dev !== fs.statSync(process.env['TMPDIR'] ?? '/tmp').dev // prettier-ignore
test.runIf(isFar).each(['nobody', 'the person’s own “git init” and “git add”'])(
  'the agents’ workspaces on another disk: the last step is still one step, and %s gets nothing of the half-made one (BUG LW-g-15)',
  async (who) => {
    const home = fs.mkdtempSync(path.join(FAR, 'score-test-'))
    const real = fsp.rename
    onTestFinished(() => {
      fsp.rename = real
      syncBuiltinESMExports()
      fs.rmSync(home, { recursive: true, force: true })
    })
    const { put, press, root, git, saved } = newFolder({ workPlace: async () => home })
    put('a.ts')
    const near: string[] = []
    fsp.rename = async (from, to) => {
      const beside = fs.readdirSync(root).filter((name) => name.includes('score'))
      if (String(to).endsWith('/.git') && beside.length > 0 && near.length === 0) {
        near.push(...beside)
        if (who !== 'nobody') {
          gitIn(root, ['init', '-q', '-b', 'main'])
          git('add', '-A')
        }
      }
      return real(from, to)
    }
    syncBuiltinESMExports()
    const done = await press()
    expect(near).toHaveLength(1)
    if (who === 'nobody') {
      expect(done).toMatchObject({ state: 'set' })
      expect(saved()).toEqual(['.gitignore', 'a.ts'])
      git('fsck', '--strict')
    } else {
      expect(done).toMatchObject({ state: 'changed' })
      expect(git('ls-files').trim().split('\n')).toEqual(['.gitignore', 'a.ts'])
    }
    expect(fs.readdirSync(root).sort()).toEqual(['.git', '.gitignore', 'a.ts'])
    expect(fs.readdirSync(home)).toEqual([])
  },
)
