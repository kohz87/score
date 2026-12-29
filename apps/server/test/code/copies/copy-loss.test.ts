import fs from 'node:fs'
import path from 'node:path'
import { expect, test, vi } from 'vitest'
import { dir } from '../../db-helpers.ts'
import { gitIn, refusal } from '../git/helpers.ts'
import { CHAT, commitIn, copies, everything, failing, inCopy, type Copies } from './helpers.ts'

// docs/bugs/v2.md: "All work in it is merged" was said of a copy with an agent's report in it, for Git ignores that folder, and Remove
// deleted it. What a person is told before Remove, with real Git.

vi.setConfig({ testTimeout: 60_000 })

async function started() {
  const h = copies()
  const { copy } = await h.start()
  const put = (name: string, text = 'x') => {
    fs.mkdirSync(path.dirname(path.join(copy.root, name)), { recursive: true })
    fs.writeFileSync(path.join(copy.root, name), text)
  }
  return { h, copy, put, lost: async () => (await h.copies.lost(copy.id)).lost }
}

test('a file that Git ignores is named before Remove, and goes only when the person was told of it', async () => {
  const { h, copy, put, lost } = await started()
  expect(await lost()).toBeNull()
  const before = await h.copies.lost(copy.id)
  put('uploads/report.txt')
  const words =
    'This copy still has 1 file that Git ignores: “uploads/report.txt”. It would be lost for good.'
  expect(await lost()).toBe(words)
  for (const evenWork of [false, before.seen])
    expect(await refusal(h.copies.remove(copy.id, { evenWork }))).toBe(
      `409 unmerged_work: ${words}`,
    )
  expect(fs.existsSync(path.join(copy.root, 'uploads/report.txt'))).toBe(true)
  await h.copies.remove(copy.id, { evenWork: (await h.copies.lost(copy.id)).seen })
  expect(fs.existsSync(copy.root)).toBe(false)
})

test('anything new since the look asks again, also where the words are the same', async () => {
  const changes: Record<string, (at: Awaited<ReturnType<typeof started>>) => void> = {
    'another text of the same length': ({ put }) => put('uploads/report.txt', 'y'),
    'one gone, one more': ({ copy, put }) => {
      fs.rmSync(path.join(copy.root, 'uploads/z.txt'))
      put('uploads/y.txt')
    },
    'an open file': ({ put }) => put('open.txt', 'y'),
    'in a repository inside': ({ put }) => put('inner/a.txt', 'y'),
    'a commit in place of another': ({ copy }) =>
      void inCopy(copy.root, 'commit', '-q', '--amend', '-m', 'Other words'),
  }
  for (const [name, change] of Object.entries(changes)) {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.mkdirSync(dir)
    const at = await started()
    const { h, copy, put, lost } = at
    commitIn(copy.root, 'done.txt', 'done')
    for (const one of ['a', 'b', 'c', 'report', 'z']) put(`uploads/${one}.txt`)
    put('open.txt')
    put('inner/a.txt')
    gitIn(path.join(copy.root, 'inner'), ['init', '-q'])
    const told = await h.copies.lost(copy.id)
    expect((await h.copies.lost(copy.id)).seen, name).toBe(told.seen)
    change(at)
    expect(await lost(), name).toBe(told.lost)
    expect(await refusal(h.copies.remove(copy.id, { evenWork: told.seen })), name).toMatch(/unmerged_work/) // prettier-ignore
    expect(fs.existsSync(copy.root), name).toBe(true)
  }
})

test('only what can surely be made again is left out, and a repeat of what was brought along', async () => {
  const { h, copy, put, lost } = await started()
  put('.git/info/exclude', '')
  fs.appendFileSync(path.join(copy.root, '.git/info/exclude'), `\n${['.next/', '.venv/', '__pycache__/', '*.pyc', 'target/', 'dist/', '.cache', 'sub/node_modules', 'CLAUDE.local.md', '.claude/worktrees/'].join('\n')}\n`) // prettier-ignore
  put('package.json', '{}')
  put('Cargo.toml')
  inCopy(copy.root, 'add', '.')
  inCopy(copy.root, 'commit', '-qm', 'Base')
  h.at.run('pull', '-q', '--no-rebase', copy.root, copy.branch!)
  for (const name of ['node_modules/a/index.js', '.next/a', '.venv/pyvenv.cfg', '.venv/lib/a.py', 'src/__pycache__/a.pyc', 'src/b.pyc', 'target/debug/a', '.cache/a']) put(name) // prettier-ignore
  put('CLAUDE.local.md', 'Mine, as it was brought')
  h.store.remember(h.at.at.own, { name: 'CLAUDE.local.md', place: 'CLAUDE.local.md', ids: [gitIn(copy.root, ['hash-object', 'CLAUDE.local.md']).trim()] }) // prettier-ignore
  expect(await lost()).toBeNull()

  // The names alone don't tell: these belong to nothing that makes them again.
  const all = ['CLAUDE.local.md', 'dist/a.js', 'docs/target/a', 'sub/node_modules/a.txt', 'uploads/link', 'src/.cache'] // prettier-ignore
  put('CLAUDE.local.md', 'Mine, and what the agent wrote')
  for (const name of all.slice(1, 4)) put(name)
  fs.appendFileSync(path.join(copy.root, '.git/info/exclude'), 'docs/target/\n')
  fs.mkdirSync(path.join(copy.root, 'uploads'))
  fs.symlinkSync('/etc/hostname', path.join(copy.root, 'uploads/link'))
  put('src/.cache')
  const said = (await lost())!
  expect(said).toContain('6 files that Git ignores: ')
  expect(said).toMatch(/ and 3 more\. It would be lost for good\.$/)
  for (const name of all) {
    const only = all.filter((one) => one !== name)
    const [here, aside] = [(one: string) => path.join(copy.root, one), (one: string) => path.join(h.base, one.replaceAll('/', '-'))] // prettier-ignore
    for (const one of only) fs.renameSync(here(one), aside(one))
    expect(await lost(), name).toBe(`This copy still has 1 file that Git ignores: “${name}”. It would be lost for good.`) // prettier-ignore
    for (const one of only) fs.renameSync(aside(one), here(one))
  }
})

test('each ignored place is named first, however many files the first of them has, and any name can be told', async () => {
  const { copy, put, lost } = await started()
  for (let n = 100; n < 160; n += 1) put(`uploads/a/${n}.txt`)
  put(`zz/${'long'.repeat(50)}.env`)
  fs.writeFileSync(Buffer.concat([Buffer.from(`${copy.root}/uploads/`), Buffer.from([0xff, 0x0a])]), 'x') // prettier-ignore
  put('b\n.sqlite')
  const said = (await lost())!
  expect(said).toMatch(/^This copy still has 63 files that Git ignores: “b .sqlite”, “uploads\/a\/100\.txt”, “….{79}” and 60 more\. /) // prettier-ignore
  // A folder that can't be read is named too.
  fs.chmodSync(path.join(copy.root, 'uploads/a'), 0)
  expect(await lost()).toMatch(/still has 4 files that Git ignores: .*“uploads\/a”/)
  fs.chmodSync(path.join(copy.root, 'uploads/a'), 0o700)
})

test('when Score can’t look, it says so, and with the project gone it still names what is in the copy', async () => {
  const { h, copy, put, lost } = await started()
  put('uploads/report.txt')
  h.at.box.bin = failing(h, 'status', 'exit 3')
  expect(await lost()).toMatch(/^Git couldn’t do this\. Score couldn’t look for work in it, so all that is only there would be lost for good\.$/) // prettier-ignore
  fs.renameSync(h.at.at.own, `${h.at.at.own}-away`)
  expect(await lost()).toMatch(/can’t tell what is merged\. This copy still has 1 file that Git ignores: “uploads\/report\.txt”\./) // prettier-ignore
  expect(fs.existsSync(copy.root)).toBe(true)
})

/** The project folder of the chat has a main branch of another name from now on, so its next goal can't go on in the old copy. */
const moved = (h: Copies) => void h.at.run('branch', '-m', 'main', 'master')
const next = async (h: Copies) =>
  h.copies.startJob(CHAT, { seen: await h.copies.look(CHAT), aside: true })

// docs/bugs/v2.md: the old copy was set aside first, so a failure left the chat with none.
test('the old copy is set aside only when the new one stands', async () => {
  const { h, copy } = await started()
  moved(h)
  const whole = everything(copy.root)
  h.at.box.bin = failing(h, 'fetch', 'exit 3')
  expect(await refusal(next(h))).toMatch(/git_unclear/)
  expect(h.store.ofChat(CHAT)).toMatchObject({ id: copy.id, set_aside_at: null })
  expect(h.store.all()).toHaveLength(1)
  expect(everything(copy.root)).toEqual(whole)

  const made = await next(h)
  expect(h.store.ofChat(CHAT)?.id).toBe(made.copy.id)
  expect(h.store.get(copy.id)?.set_aside_at).not.toBeNull()
})
