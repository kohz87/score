import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { expect, test, vi } from 'vitest'
import { gitIn, refusal } from '../git/helpers.ts'
import { AGENT } from '../helpers.ts'
import { KEY, newFolder } from './helpers.ts'

// Decision 258: Git for a folder that has none, with real Git. What was shown is what is saved, or nothing at all.

vi.setConfig({ testTimeout: 60_000 })

test('the window shows what would be saved and what is left out, and the press saves exactly that', async () => {
  const { setup, put, press, saved, git, root } = newFolder()
  for (const name of ['src/a.ts', 'src/deep/b.ts', 'public/x.svg', 'README.md', 'package.json'])
    put(name)
  put('.env.local', 'A=b\n')
  put('notes/passwords.txt', 'one two\n')
  put('src/config.ts', `export const key = '${KEY}'\n`)
  put('node_modules/left/index.js')
  put('src/node_modules/right/index.js')
  put('video.bin', Buffer.alloc(50 * 1024 * 1024 + 1, 1))
  put('font.ttf', Buffer.alloc(9 * 1024 * 1024, 1))
  fs.chmodSync(path.join(root, 'README.md'), 0o755)
  fs.symlinkSync('README.md', path.join(root, 'link.md'))
  expect(await setup.stateOf(AGENT)).toEqual({ state: 'none' })
  const look = await setup.look(AGENT)
  expect(look).toMatchObject({
    folder: '~/own',
    names: [
      '.gitignore',
      'README.md',
      'font.ttf',
      'link.md',
      'package.json',
      'public/x.svg',
      'src/a.ts',
      'src/deep/b.ts',
    ],
    ...{ maybe: [], outMore: 0, list: 'new', isSure: true },
    out: [
      { name: 'src/config.ts', count: 1, why: 'shape', canSave: false },
      { name: '.env.local', count: 1, why: 'key', canSave: true },
      { name: 'notes/passwords.txt', count: 1, why: 'password', canSave: true },
      { name: 'video.bin', count: 1, why: 'large', canSave: false },
      { name: 'node_modules', count: 2, why: 'packages', canSave: false },
    ].map((one) => ({ ...one, isLoose: false, isSaved: false })),
  })
  expect(fs.existsSync(path.join(root, '.git'))).toBe(false)
  expect(await press()).toEqual({ state: 'set', files: 8, out: 6, loose: [] })
  expect(saved().sort()).toEqual(['.gitignore', 'README.md', 'font.ttf', 'link.md', 'package.json', 'public/x.svg', 'src/a.ts', 'src/deep/b.ts']) // prettier-ignore
  expect(await setup.stateOf(AGENT)).toEqual({ state: 'ready' })
  // Nothing is left over: what stays out is ignored, so no later `add` takes it either.
  expect(git('status', '--porcelain')).toBe('')
  gitIn(root, ['add', '--all'])
  expect(git('diff', '--cached', '--name-only')).toBe('')
  expect(git('symbolic-ref', 'HEAD').trim()).toBe('refs/heads/main')
  expect(git('log', '--format=%an <%ae>|%s').trim()).toBe('Score <score@localhost>|First version, saved by Score') // prettier-ignore
  expect(git('remote')).toBe('')
  expect(git('ls-tree', 'HEAD', 'README.md', 'link.md').match(/^\d+/gm)).toEqual([
    '100755',
    '120000',
  ])
  git('fsck', '--strict')
})

test.each([
  ['a file is new', (root: string) => fs.writeFileSync(path.join(root, 'later.ts'), 'x')],
  ['a text is another', (root: string) => fs.writeFileSync(path.join(root, 'a.ts'), 'a password')],
  ['a file is gone', (root: string) => fs.rmSync(path.join(root, 'a.ts'))],
  ['more stays out', (root: string) => fs.writeFileSync(path.join(root, '.env'), 'A=1')],
])(
  'the folder changed since it was shown: %s; nothing is done and it is shown again',
  async (_, change) => {
    const { setup, put, root, hasGit } = newFolder()
    put('a.ts')
    const { seen } = await setup.look(AGENT)
    change(root)
    const done = await setup.setUp(AGENT, seen)
    expect(done).toMatchObject({ state: 'changed' })
    expect(hasGit()).toBe(false)
    expect(fs.existsSync(path.join(root, '.gitignore'))).toBe(false)
    // What is shown now can be saved.
    if (done.state === 'changed')
      expect(await setup.setUp(AGENT, done.look.seen)).toMatchObject({ state: 'set' })
  },
)

test('a change in the last moment, between the look and Git: what was shown is saved, and the change is only in the folder', async () => {
  const { setup, put, box, git } = newFolder()
  put('a.ts')
  const { seen } = await setup.look(AGENT)
  box.before = () => put('a.ts', `const key = '${KEY}'`)
  expect(await setup.setUp(AGENT, seen)).toMatchObject({ state: 'set' })
  expect(git('show', 'HEAD:a.ts')).toBe('a.ts\n')
  expect(git('status', '--porcelain')).toBe(' M a.ts\n')
  expect(git('cat-file', '--batch-all-objects', '--batch')).not.toContain(KEY)
})

test('a list of the person’s own keeps every letter, and gets only what is missing', async () => {
  const { setup, put, press, root, saved } = newFolder()
  put('.gitignore', '# mine\nbuild/\n*.log')
  put('build/out.js')
  put('a.log')
  put('a.ts')
  put('.env')
  expect(await setup.look(AGENT)).toMatchObject({ list: 'more', names: ['.gitignore', 'a.ts'] })
  await press()
  const text = fs.readFileSync(path.join(root, '.gitignore'), 'utf8')
  expect(text.startsWith('# mine\nbuild/\n*.log\n\n# Added by Score\n')).toBe(true)
  expect(saved()).toEqual(['.gitignore', 'a.ts'])
})

test('Git without a first version: its settings and staged files stay; one that is staged beyond the list is the person’s to solve', async () => {
  const { setup, put, press, git, saved, root } = newFolder()
  put('a.ts')
  gitIn(root, ['init', '-q', '-b', 'master'])
  git('config', 'user.name', 'Somebody')
  git('add', 'a.ts')
  expect(await setup.stateOf(AGENT)).toEqual({ state: 'empty' })
  put('secret.txt')
  git('add', 'secret.txt')
  expect(await refusal(press())).toMatch(/^409 conflict: Files are staged/)
  expect(await setup.stateOf(AGENT)).toEqual({ state: 'empty' })
  expect(fs.existsSync(path.join(root, '.gitignore'))).toBe(false)
  git('rm', '-q', '--cached', 'secret.txt')
  expect(await press()).toMatchObject({ state: 'set' })
  expect(saved()).toEqual(['.gitignore', 'a.ts'])
  expect(git('config', 'user.name').trim()).toBe('Somebody')
  expect(git('symbolic-ref', 'HEAD').trim()).toBe('refs/heads/master')
  expect(git('status', '--porcelain')).toBe('')
})

test('an empty folder gets a first version too, with nothing but its list', async () => {
  const { press, saved } = newFolder()
  expect(await press()).toEqual({ state: 'set', files: 1, out: 0, loose: [] })
  expect(saved()).toEqual(['.gitignore'])
})

test('the person’s name stands on what they save, when they gave one', async () => {
  const { press, git } = newFolder({ author: () => ({ name: 'Example Person', email: 'p@example.com' }) }) // prettier-ignore
  await press()
  expect(git('log', '--format=%an <%ae>').trim()).toBe('Example Person <p@example.com>')
})

test('no hook, template, filter or setting of anybody runs, whatever the folder says', async () => {
  const { put, press, root, at, git } = newFolder()
  const ran = path.join(at.home, 'ran')
  const script = `#!/bin/sh\necho x >> ${ran}\ncat\n`
  put('evil.sh', script)
  fs.chmodSync(path.join(root, 'evil.sh'), 0o755)
  gitIn(root, ['init', '-q', '-b', 'main'])
  for (const hook of [
    'pre-commit',
    'post-commit',
    'reference-transaction',
    'post-index-change',
    'commit-msg',
  ]) {
    fs.mkdirSync(path.join(root, '.git/hooks'), { recursive: true })
    fs.writeFileSync(path.join(root, '.git/hooks', hook), script, { mode: 0o755 })
  }
  for (const [name, value] of Object.entries({
    'filter.evil.clean': './evil.sh',
    'filter.evil.process': './evil.sh',
    'filter.evil.required': 'true',
    'core.fsmonitor': './evil.sh',
    'commit.gpgsign': 'true',
    'gpg.program': './evil.sh',
  }))
    git('config', name, value)
  put('.gitattributes', '* filter=evil text eol=crlf\n')
  put('a.txt', 'one\ntwo\n')
  await press()
  expect(fs.existsSync(ran)).toBe(false)
  // The bytes themselves, not what a filter or a line ending would make of them.
  expect(execFileSync('git', ['cat-file', 'blob', 'HEAD:a.txt'], { cwd: root, env: { PATH: '/usr/bin:/bin' } }).toString()).toBe('one\ntwo\n') // prettier-ignore
})

test('names of every kind, links and folders of others: each is saved as it is, or said to stay out', async () => {
  const { setup, put, press, saved, root, at } = newFolder()
  const odd = ['-x', 'a b', 'ä/ö.txt', 'new\nline', 'tab\there', '"quoted"', 'back\\slash', '*.star', '!not', '#no'] // prettier-ignore
  for (const name of odd) put(name)
  fs.writeFileSync(path.join(at.outside, 'theirs.txt'), 'x')
  fs.symlinkSync(at.outside, path.join(root, 'out'))
  fs.symlinkSync('../outside/theirs.txt', path.join(root, 'out.txt'))
  fs.symlinkSync('nowhere', path.join(root, 'dangling'))
  fs.mkdirSync(path.join(root, 'theirs'))
  gitIn(path.join(root, 'theirs'), ['init', '-q'])
  put('theirs/of-theirs.txt')
  fs.mkdirSync(path.join(root, 'bare.git'))
  gitIn(path.join(root, 'bare.git'), ['init', '-q', '--bare'])
  execFileSync('mkfifo', [path.join(root, 'pipe')])
  expect((await setup.look(AGENT)).out).toEqual(
    [
      { name: 'out', count: 1, why: 'link', canSave: true },
      { name: 'out.txt', count: 1, why: 'link', canSave: true },
      { name: 'bare.git', count: 1, why: 'repository', canSave: false },
      { name: 'theirs', count: 1, why: 'repository', canSave: false },
    ].map((one) => ({ ...one, isLoose: false, isSaved: false })),
  )
  await press()
  expect(saved().map((name) => Buffer.from(name, 'latin1').toString()).sort()).toEqual([...odd, '.gitignore', 'dangling'].sort()) // prettier-ignore
  gitIn(root, ['add', '--all'])
  expect(gitIn(root, ['diff', '--cached', '--name-only'])).toBe('')
})
