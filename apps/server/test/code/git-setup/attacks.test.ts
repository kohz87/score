import fs from 'node:fs'
import path from 'node:path'
import { expect, test, vi } from 'vitest'
import { gitIn } from '../git/helpers.ts'
import { AGENT } from '../helpers.ts'
import { newFolder } from './helpers.ts'

// What a review found in decision 258 (BUGS LW-g-2 to LW-g-9): each of these once saved, lost or promised something wrong.

vi.setConfig({ testTimeout: 60_000 })
type Folder = ReturnType<typeof newFolder>
const outOf = async ({ setup }: Folder) =>
  Object.fromEntries((await setup.look(AGENT)).out.map(({ name, why }) => [name, why]))

const PLAIN_WORD = ['cor', 'rect', 'horse'].join('')
test('where another list lets it in again, the window says so, and Git agrees (BUG LW-g-6)', async () => {
  const folder = newFolder()
  const { setup, put, press, root } = folder
  put('sub/.gitignore', '!.env\n!keys.txt\n')
  put('sub/.env', 'A=1')
  put('sub/keys.txt', `password=${PLAIN_WORD}1`)
  put('other/.env', 'A=1')
  const { out } = await setup.look(AGENT)
  expect(out).toEqual([
    { name: 'other/.env', count: 1, why: 'key', isLoose: false, isSaved: false, canSave: true },
    { name: 'sub/.env', count: 1, why: 'key', isLoose: true, isSaved: false, canSave: true },
  ])
  expect((await setup.look(AGENT, { save: new Set(), leave: new Set(['sub/keys.txt']) })).maybe).toEqual([{ name: 'sub/keys.txt', why: 'password', isOut: true, isLoose: true }]) // prettier-ignore
  // Git's own look finds nothing that the window hadn't said.
  expect(await press({ leave: ['sub/keys.txt'] })).toEqual({
    state: 'set',
    files: 2,
    out: 3,
    loose: [],
  })
  expect(folder.saved()).toEqual(['.gitignore', 'sub/.gitignore'])
  expect(gitIn(root, ['status', '--porcelain', '-uall']).trim().split('\n')).toEqual(['?? sub/.env', '?? sub/keys.txt']) // prettier-ignore
})

test('when Git itself says otherwise than Score had thought, the answer names it (BUG LW-g-6)', async () => {
  const { put, press, box, at } = newFolder()
  put('.env', 'A=1')
  // Another Git, which ignores nothing.
  box.bin = path.join(at.home, 'bin')
  fs.mkdirSync(box.bin)
  fs.writeFileSync(path.join(box.bin, 'git'), '#!/bin/sh\ncase "$*" in *check-ignore*) cat > /dev/null; exit 1;; esac\nexec /usr/bin/git "$@"\n', { mode: 0o755 }) // prettier-ignore
  expect(await press()).toEqual({ state: 'set', files: 1, out: 1, loose: ['.env'] })
})

test.each([
  ['Latin-1', Buffer.from('# caf\u{e9}\nna\u{ef}ve\n', 'latin1'), '\n'],
  ['Windows line ends', Buffer.from('build/\r\n*.log\r\n'), '\r\n'],
  ['no last line end', Buffer.from('build/'), '\n'],
])(
  'the person’s list only gets more bytes at its end, and keeps its mode: %s (BUG LW-g-5)',
  async (_, text, end) => {
    const { put, press, root, git } = newFolder()
    const list = path.join(root, '.gitignore')
    put('.gitignore', text)
    put('.env', 'A=1')
    fs.chmodSync(list, 0o600)
    const { ino } = fs.statSync(list)
    expect(await press()).toMatchObject({ state: 'set' })
    const now = fs.readFileSync(list)
    expect(now.subarray(0, text.length).equals(text)).toBe(true)
    expect(now.length).toBeGreaterThan(text.length)
    const added = now.toString('latin1', text.length)
    expect(added.replaceAll(end, '')).not.toMatch(/[\r\n]/)
    expect([fs.statSync(list).mode & 0o777, fs.statSync(list).ino]).toEqual([0o600, ino])
    expect(git('status', '--porcelain')).toBe('')
  },
)

test('a name that Git never saves is shown as left out, and not counted (BUG LW-g-8)', async () => {
  const folder = newFolder()
  for (const name of [
    'a.ts',
    '.GIT/x',
    'git~1',
    'sub/.Git/y',
    '.git .',
    'deep/GIT~1/z',
    '.g\u{200c}it',
  ])
    folder.put(name)
  fs.symlinkSync('a.ts', path.join(folder.root, '.gitmodules'))
  expect(Object.keys(await outOf(folder)).sort()).toEqual(['.GIT', '.git .', '.gitmodules', '.g\u{200c}it', 'deep/GIT~1', 'git~1', 'sub/.Git'].sort()) // prettier-ignore
  await folder.press()
  expect(folder.saved()).toEqual(['.gitignore', 'a.ts'])
})

test('what the repository’s own “info/exclude” names stays out (BUG LW-g-7)', async () => {
  const folder = newFolder()
  gitIn(folder.root, ['init', '-q', '-b', 'main'])
  fs.writeFileSync(path.join(folder.root, '.git/info/exclude'), 'private/\n')
  folder.put('private/x.txt')
  folder.put('a.ts')
  expect(await outOf(folder)).toEqual({ private: 'ignored' })
  await folder.press()
  expect(folder.saved()).toEqual(['.gitignore', 'a.ts'])
  expect(fs.readFileSync(path.join(folder.root, '.gitignore'), 'utf8')).not.toContain('private')
})

test('what the person’s list for all projects names stays out (BUG LW-g-7)', async () => {
  const folder = newFolder()
  fs.mkdirSync(path.join(folder.at.home, '.config/git'), { recursive: true })
  fs.writeFileSync(path.join(folder.at.home, '.config/git/ignore'), '*.swp\n')
  folder.put('a.swp')
  folder.put('a.ts')
  expect(await outOf(folder)).toEqual({ 'a.swp': 'ignored' })
  await folder.press()
  expect(folder.saved()).toEqual(['.gitignore', 'a.ts'])
  // The box knows no list of the person's, so the folder's own list has to say it too.
  expect(folder.git('status', '--porcelain')).toBe('')
})

test.each<[string, Record<string, string>, boolean, string[]]>([
  ['by a setting', { '.gitconfig': '[user]\n\tname = x\n[core]\n\texcludesFile = "~/my list" # mine\n', 'my list': 'a.swp\n' }, true, ['a.swp']], // prettier-ignore
  ['in a file that is taken in', { '.gitconfig': '[include]\npath = more\n', more: '[Core] ExcludesFile=~/l\n', l: 'a.swp' }, true, ['a.swp']], // prettier-ignore
  ['none on purpose', { '.gitconfig': '[core]\nexcludesfile =\n', '.config/git/ignore': 'a.swp' }, true, []], // prettier-ignore
  ['only under a condition', { '.gitconfig': '[includeIf "gitdir:~/x"]\npath = more\n', more: '[core]\nexcludesfile=~/l\n' }, false, []], // prettier-ignore
  ['a condition for something else', { '.gitconfig': '[includeIf "gitdir:~/x"]\npath = more\n', more: '[user]\nname=x\n' }, true, []], // prettier-ignore
  ['in the folder of Git itself', { '.gitconfig': '[core]\nexcludesfile=%(prefix)/x\n' }, false, []], // prettier-ignore
  ['a circle', { '.gitconfig': '[include]\npath = .gitconfig\n' }, false, []],
  ['too large', { '.config/git/ignore': 'a.swp\n'.repeat(9000) }, false, []],
])(
  'the person’s list for all projects, %s: Score reads it, or says that it can’t (BUG LW-g-7)',
  async (_, files, isSure, out) => {
    const folder = newFolder()
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(folder.at.home, name)), { recursive: true })
      fs.writeFileSync(path.join(folder.at.home, name), text)
    }
    folder.put('a.swp')
    expect(await folder.setup.look(AGENT)).toMatchObject({ isSure, out: out.map((name) => ({ name, why: 'ignored' })) }) // prettier-ignore
  },
)

/** The longest time that nobody else got a turn. */
async function longestIn(work: () => Promise<unknown>): Promise<number> {
  let [last, longest] = [performance.now(), 0]
  const turn = () => {
    longest = Math.max(longest, performance.now() - last)
    last = performance.now()
  }
  const timer = setInterval(turn, 1)
  await work()
  turn()
  clearInterval(timer)
  return longest
}

test('neither does a folder with very many names (BUG LW-g-9)', async () => {
  const { setup, root } = newFolder()
  fs.mkdirSync(path.join(root, 'many'))
  for (let n = 0; n < 60_000; n += 1) fs.writeFileSync(path.join(root, 'many', `file-${n}.log`), '')
  fs.writeFileSync(path.join(root, '.gitignore'), '*7.log\n*8.log\n*9.log\n*6.log\n*5.log\n*4.log\n*3.log\n') // prettier-ignore
  expect(await longestIn(async () => setup.look(AGENT))).toBeLessThan(200)
})

test('a contrived file never holds the server up for 200 ms (BUG LW-g-9)', async () => {
  const { setup, put } = newFolder()
  const size = 8 * 1024 * 1024 - 100
  for (const [n, part] of [
    'password ',
    'password=" ',
    '-----BEGIN PRIVATE KEY',
    '://a:',
    '<password>',
    'key="password" value ',
    'aB3',
    '\n',
    'token: ',
    ';pwd=',
    'sk-',
    'define("password", ',
    'A',
  ].entries())
    // prettier-ignore
    put(`f${n}.txt`, part.repeat(Math.ceil(size / part.length)).slice(0, size))
  expect(await longestIn(async () => setup.look(AGENT))).toBeLessThan(200)
})
