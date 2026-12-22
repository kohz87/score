import fc from 'fast-check'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { configIsRisky, gitStatus } from '../../src/workspace/git.ts'

// Opening the workspace page runs `git status` as Score's user: nothing an agent left in the folder may start with it.

let base: string
let root: string
let marker: string
let program: string
const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-C', root, '-c', 'user.email=t@example.com', '-c', 'user.name=T', ...args],
    {
      stdio: 'pipe',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    },
  ).toString()
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'score-git-')))
  root = join(base, 'work')
  marker = join(base, 'ran')
  program = join(base, 'program.sh')
  writeFileSync(program, `#!/bin/sh\ntouch '${marker}'\ncat\n`, { mode: 0o755 })
  execFileSync('git', ['init', '-q', '-b', 'trunk', root])
  writeFileSync(join(root, 'a.txt'), 'one\n')
  git('add', 'a.txt')
  git('commit', '-q', '-m', 'first')
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

test('a filter in the second configuration file never runs', async () => {
  git('config', 'extensions.worktreeConfig', 'true')
  writeFileSync(join(root, '.git', 'config.worktree'), `[filter "x"]\n\tclean = ${program}\n`)
  writeFileSync(join(root, '.gitattributes'), '*.txt filter=x\n')
  writeFileSync(join(root, 'a.txt'), 'two\n')
  expect(await gitStatus(root)).toBeNull()
  expect(existsSync(marker)).toBe(false)
  // It is a trap: git by itself falls into it.
  git('status', '--porcelain')
  expect(existsSync(marker)).toBe(true)
})

test('a missing object is never fetched with a program the repository names', async () => {
  // Git waits for an answer of this one, so it ends at once.
  writeFileSync(program, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`)
  const tree = git('rev-parse', 'HEAD^{tree}').trim()
  for (const [name, value] of [
    ['core.repositoryFormatVersion', '1'],
    ['extensions.partialClone', 'o'],
    ['remote.o.promisor', 'true'],
    ['remote.o.url', root],
    ['remote.o.uploadpack', program],
  ] as const)
    git('config', name, value)
  rmSync(join(root, '.git', 'objects', tree.slice(0, 2), tree.slice(2)))
  expect(await gitStatus(root)).toBeNull()
  expect(existsSync(marker)).toBe(false)
  expect(() => git('status', '--porcelain')).toThrow()
  expect(existsSync(marker)).toBe(true)
})

test('a key that can start a program is seen in any case, among any others', () => {
  const risky = fc.constantFrom(
    ...[
      'extensions.worktreeconfig',
      'extensions.partialclone',
      'filter.x.clean',
      'filter.x.process',
    ],
    ...['core.fsmonitor', 'core.hookspath', 'core.sshcommand', 'include.path', 'diff.x.textconv'],
    ...['remote.o.uploadpack', 'remote.o.promisor', 'remote.a.b.vcs', 'protocol.ext.allow'],
  )
  const plain = fc.constantFrom(
    ...['core.bare', 'user.name', 'remote.origin.url', 'remote.origin.fetch', 'branch.x.merge'],
    ...['core.repositoryformatversion', 'extensions.objectformat'],
  )
  const entry = (key: string) => `${key}\nfilter.x.clean`
  fc.assert(
    fc.property(fc.array(plain), risky, fc.array(plain), fc.boolean(), (a, key, b, upper) => {
      const list = (keys: string[]) => keys.map(entry).join('\0')
      expect(configIsRisky(list([...a, upper ? key.toUpperCase() : key, ...b]))).toBe(true)
      expect(configIsRisky(list([...a, ...b]))).toBe(false)
    }),
  )
})
