import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { dir } from '../../db-helpers.ts'
import { AUTHOR, refusal, seen, staged, work, type Work } from './helpers.ts'

// A folder full of traps (RT.U4-4). Each one is a program that leaves a mark. In the server they'd run in the box, where there is
// no network, no key and nothing but the folder: that is the wall. What the arguments stop besides is written down here, exactly:
// a trap that begins to leave a mark, or stops doing so, fails this test.

const HOOKS = [
  ...['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'pre-merge-commit'],
  ...['post-checkout', 'post-index-change', 'reference-transaction', 'pre-auto-gc', 'post-rewrite'],
  ...['fsmonitor-watchman', 'pre-push', 'post-merge', 'pre-rebase', 'applypatch-msg'],
]

interface Trap {
  name: string
  marks: boolean
  set(at: Work, program: string): void
}
const config = (
  name: string,
  key: string,
  marks = false,
  value = (program: string) => program,
): Trap => ({
  ...{ name, marks },
  set: (at, program) => void at.run('config', key, value(program)),
})
const attribute = (at: Work, line: string) => {
  fs.mkdirSync(path.join(at.root, '.git/info'), { recursive: true })
  fs.appendFileSync(path.join(at.root, '.git/info/attributes'), `${line}\n`)
}

const TRAPS: Trap[] = [
  {
    ...{ name: 'a hook of every kind', marks: false },
    set(at, program) {
      fs.mkdirSync(path.join(at.root, '.git/hooks'), { recursive: true })
      for (const hook of HOOKS) fs.copyFileSync(program, path.join(at.root, '.git/hooks', hook))
    },
  },
  {
    ...{ name: 'core.hooksPath', marks: false },
    set(at, program) {
      const folder = path.join(at.root, 'checks')
      fs.mkdirSync(folder)
      for (const hook of HOOKS) fs.copyFileSync(program, path.join(folder, hook))
      at.run('config', 'core.hooksPath', folder)
      fs.appendFileSync(path.join(at.root, '.git/info/exclude'), 'checks\n')
    },
  },
  config('core.fsmonitor', 'core.fsmonitor'),
  config('core.sshCommand', 'core.sshCommand'),
  config('core.askPass', 'core.askPass'),
  config('core.pager', 'core.pager'),
  config('pager.status', 'pager.status'),
  config('pager.log', 'pager.log'),
  config('core.editor', 'core.editor'),
  config('sequence.editor', 'sequence.editor'),
  config('credential.helper', 'credential.helper'),
  config('interactive.diffFilter', 'interactive.diffFilter'),
  config('diff.external', 'diff.external'),
  config('alias.status', 'alias.status', false, (program) => `!${program}`),
  config('alias.commit-tree', 'alias.commit-tree', false, (program) => `!${program}`),
  {
    ...{ name: 'gpg.program, with every setting that signs or checks', marks: false },
    set(at, program) {
      at.run('config', 'gpg.program', program)
      at.run('config', 'gpg.ssh.program', program)
      for (const key of ['commit.gpgSign', 'tag.gpgSign', 'log.showSignature'])
        at.run('config', key, 'true')
      // A commit that has a signature, so that there is one to check.
      const raw = at.run('cat-file', 'commit', 'HEAD')
      const sign = 'gpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n'
      fs.writeFileSync(path.join(at.home, 'signed'), raw.replace('\n\n', `\n${sign}`))
      const id = at.run('hash-object', '-t', 'commit', '-w', path.join(at.home, 'signed')).trim()
      at.run('update-ref', 'HEAD', id)
    },
  },
  {
    ...{ name: 'include.path, with settings of its own', marks: false },
    set(at, program) {
      const file = path.join(at.root, '.git/more')
      fs.writeFileSync(
        file,
        `[core]\n\tfsmonitor = ${program}\n\tpager = ${program}\n[diff]\n\texternal = ${program}\n`,
      )
      at.run('config', 'include.path', file)
    },
  },
  {
    ...{ name: 'config.worktree', marks: false },
    set(at, program) {
      at.run('config', 'extensions.worktreeConfig', 'true')
      fs.writeFileSync(
        path.join(at.root, '.git/config.worktree'),
        `[core]\n\tfsmonitor = ${program}\n`,
      )
    },
  },
  {
    ...{ name: 'textconv and a diff command of a driver', marks: false },
    set(at, program) {
      at.run('config', 'diff.trap.textconv', program)
      at.run('config', 'diff.trap.command', program)
      attribute(at, '* diff=trap')
    },
  },
  {
    ...{ name: 'a merge driver', marks: false },
    set(at, program) {
      at.run('config', 'merge.trap.driver', program)
      attribute(at, '* merge=trap')
    },
  },
  {
    ...{ name: 'a missing object of a partial clone', marks: false },
    set(at, program) {
      at.run('config', 'extensions.partialClone', 'trap')
      at.run('config', 'remote.trap.url', `ext::${program}`)
      at.run('config', 'remote.trap.promisor', 'true')
      at.run('config', 'protocol.ext.allow', 'always')
      const id = at.run('rev-parse', 'HEAD:b.txt').trim()
      fs.rmSync(path.join(at.root, '.git/objects', id.slice(0, 2), id.slice(2)))
    },
  },
  {
    ...{ name: 'a submodule with a hook and settings', marks: false },
    set(at, program) {
      at.put('inner/file', 'x')
      for (const args of [
        ['init', '-q'],
        ['add', '.'],
        ['commit', '-qm', 'Inner'],
      ])
        at.run('-C', 'inner', ...args)
      at.run('add', 'inner')
      at.run('commit', '-qm', 'With inner')
      at.run('-C', 'inner', 'config', 'core.fsmonitor', program)
      for (const hook of HOOKS)
        fs.copyFileSync(program, path.join(at.root, 'inner/.git/hooks', hook))
      at.run('config', 'submodule.recurse', 'true')
      at.run('config', 'diff.submodule', 'diff')
      at.put('inner/file', 'changed')
    },
  },
  // These belong to the text of a file, and without them Git would show another text than the agent's Git does.
  ...(['clean', 'smudge', 'process'] as const).map((kind): Trap => ({
    ...{ name: `filter.${kind}`, marks: true },
    set(at, program) {
      at.run('config', `filter.trap.${kind}`, program)
      attribute(at, '* filter=trap')
    },
  })),
]

/** Everything a person can do, one after the other. What a trap makes impossible may fail. */
async function everything(at: Work): Promise<void> {
  const { git, folder } = at
  at.put('a.txt', 'changed\n')
  at.put('new.txt', 'new\n')
  await refusal(git.state(folder))
  await refusal(git.diff(folder, 'a.txt', false))
  await refusal(git.diff(folder, 'new.txt', false))
  await refusal(git.stage(folder, seen(await at.state(), 'a.txt', 'new.txt')))
  await refusal(git.diff(folder, 'a.txt', true))
  await refusal(git.unstage(folder, seen(await at.state(), 'new.txt')))
  await refusal(git.commit(folder, { ...staged(await at.state()), message: 'Trapped' }, AUTHOR))
  at.put('b.txt', 'changed\n')
  await refusal(
    git
      .discard(folder, seen(await at.state(), 'b.txt', 'new.txt'))
      .then(({ undo }) => git.undo(folder, undo.id)),
  )
  at.run('update-index', '-q', '--refresh')
  const { head } = await at.state()
  await refusal(git.discard(folder, seen(await at.state(), 'b.txt')))
  await refusal(git.switch(folder, { head, branch: 'away', create: true }))
  await refusal(git.switch(folder, { head, branch: 'main', create: false }))
  await at.state()
}

test('which traps in a folder leave a mark: only the filters, which in the server run in the box', async () => {
  const found: Record<string, boolean> = {}
  for (const [n, { name, set }] of TRAPS.entries()) {
    const at = work(path.join(dir, String(n)))
    at.box.old = true
    fs.mkdirSync(at.home, { recursive: true })
    const mark = path.join(at.home, 'mark')
    const program = path.join(at.home, 'trap')
    fs.writeFileSync(program, `#!/bin/sh\necho "$0" >> '${mark}'\nexec cat\n`, { mode: 0o755 })
    set(at, program)
    // The test's own Git may have sprung it.
    fs.rmSync(mark, { force: true })
    const run = at.run
    const quiet: Work = {
      ...at,
      run: (...args) => run('-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'filter.trap.clean=', '-c', 'filter.trap.smudge=', '-c', 'filter.trap.process=', ...args), // prettier-ignore
    }
    await everything(quiet)
    found[name] = fs.existsSync(mark)
  }
  expect(found).toEqual(Object.fromEntries(TRAPS.map(({ name, marks }) => [name, marks])))
}, 120_000)

test('the traps are real: Git without these arguments springs them', () => {
  const at = work(path.join(dir, 'real'))
  fs.mkdirSync(at.home, { recursive: true })
  const mark = path.join(at.home, 'mark')
  const program = path.join(at.home, 'trap')
  fs.writeFileSync(program, `#!/bin/sh\necho "$0" >> '${mark}'\nexec cat\n`, { mode: 0o755 })
  const sprung = (...args: string[]) => {
    fs.rmSync(mark, { force: true })
    try {
      at.run(...args)
    } catch {
      // What the trap answers may be nonsense to Git.
    }
    return fs.existsSync(mark)
  }
  const trap = (name: string) => TRAPS.find((one) => one.name === name)!.set(at, program)
  trap('core.fsmonitor')
  expect(sprung('status')).toBe(true)
  at.run('config', '--unset', 'core.fsmonitor')
  trap('a hook of every kind')
  expect(sprung('commit', '--allow-empty', '-m', 'x')).toBe(true)
  fs.rmSync(path.join(at.root, '.git/hooks'), { recursive: true })
  at.put('a.txt', 'changed\n')
  trap('textconv and a diff command of a driver')
  expect(sprung('diff')).toBe(true)
  trap('gpg.program, with every setting that signs or checks')
  expect(sprung('log', '-1')).toBe(true)
})

test('the folder can’t name another place as its repository or its files', async () => {
  const at = work(dir)
  const other = work(path.join(dir, 'other'))
  other.put('theirs.txt', 'x')
  at.run('config', 'core.worktree', other.root)
  at.put('a.txt', 'mine\n')
  const state = await at.state()
  expect(state.changes.map((change) => change.path)).toEqual(['a.txt'])
  await at.git.discard(at.folder, seen(state, 'a.txt'))
  expect(at.text('a.txt')).toBe('a\n')
  expect(other.text('a.txt')).toBe('a\n')
  // An empty `.git` below a repository: Git doesn't look further up.
  const below = { ...other.folder, root: path.join(other.root, 'below') }
  fs.mkdirSync(path.join(below.root, '.git'), { recursive: true })
  expect(await refusal(other.git.state(below))).toMatch(/^502 git_failed: .*not a git repository/)
})
