import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { CODE_OWN_PROGRAMS } from '@score/contract'
import { expect, test } from 'vitest'
import { dir } from '../../db-helpers.ts'
import { AUTHOR, refusal, seen, work } from './helpers.ts'

// U4-11e: outside the box Git starts what a repository's settings and hooks name. Score says so and starts none of it.

test('U4-11e: settings that name a program are seen by their names alone, and nothing of them runs', async () => {
  const mark = path.join(dir, 'ran')
  const script = path.join(dir, 'trap')
  fs.writeFileSync(script, `#!/bin/sh\ntouch '${mark}'\n`, { mode: 0o755 })
  const settings = [
    ...['core.fsmonitor', 'core.sshCommand', 'core.hooksPath', 'core.pager', 'core.editor'],
    ...['core.gitProxy', 'core.askPass', 'core.alternateRefsCommand', 'sequence.editor'],
    ...['credential.helper', 'credential.https://git.example.helper', 'pager.log', 'alias.st'],
    ...['filter.x.clean', 'filter.x.smudge', 'filter.a.b.process', 'diff.external'],
    ...['diff.x.command', 'diff.x.textconv', 'merge.x.driver', 'interactive.diffFilter'],
    ...['gpg.program', 'gpg.ssh.program', 'gpg.ssh.defaultKeyCommand', 'remote.origin.uploadpack'],
    ...['remote.origin.receivepack', 'remote.origin.vcs', 'mergetool.x.cmd', 'difftool.x.path'],
    ...['trailer.x.command', 'tar.x.command', 'submodule.x.update', 'include.path'],
    ...['includeIf.gitdir:/x/.path', 'protocol.ext.allow', 'browser.x.cmd'],
  ]
  const at = work(dir)
  expect(await at.state()).toMatchObject({ hooks: false, programs: false })
  for (const name of settings) {
    at.run('config', name, /include/i.test(name) ? '/dev/null' : script)
    expect((await at.state()).programs, name).toBe(true)
    at.run('config', '--unset', name)
  }
  expect((await at.state()).programs).toBe(false)
  expect(fs.existsSync(mark)).toBe(false)
  // In a file the settings name, and in those of one work tree.
  at.put('.git/more', '[alias]\n\tx = !true\n')
  at.run('config', 'include.path', 'more')
  expect((await at.state()).programs).toBe(true)
  at.run('config', '--unset', 'include.path')
  at.run('config', 'extensions.worktreeConfig', 'true')
  at.run('config', '--worktree', 'core.fsmonitor', script)
  expect((await at.state()).programs).toBe(true)
  expect(fs.existsSync(mark)).toBe(false)
  // The proof that this trap works.
  spawnSync('git', ['status'], { cwd: at.root, env: { PATH: process.env['PATH'] } })
  expect(fs.existsSync(mark)).toBe(true)
})

test('U4-11e: an ordinary repository gives no warning: samples, no hooks, an empty folder, usual settings', async () => {
  const at = work(dir)
  at.run('config', 'user.name', 'Somebody')
  at.run('config', 'remote.origin.url', 'https://git.example/team/app')
  at.run('config', 'branch.main.remote', 'origin')
  at.run('config', 'pull.rebase', 'true')
  const hooks = path.join(at.root, '.git/hooks')
  const quiet = async () => {
    const { hooks: some, programs } = await at.state()
    expect([some, programs]).toEqual([false, false])
  }
  at.put('.git/hooks/pre-commit.sample', '#!/bin/sh')
  await quiet()
  fs.rmSync(hooks, { recursive: true })
  await quiet()
  fs.mkdirSync(hooks)
  await quiet()
})

test('U4-11e: every sentence that sends a person to their own terminal says it, and only then', async () => {
  const at = work(dir)
  const commit = async () => {
    const state = await at.state()
    const files = seen(state, ...state.changes.map((change) => change.path))
    return refusal(at.git.commit(at.folder, { ...files, message: 'x' }, AUTHOR))
  }
  at.put('.git/MERGE_HEAD', 'x')
  at.put('a.txt', 'a2\n')
  at.run('add', '.')
  const plain = await commit()
  expect(plain).toMatch(/or do it in your own terminal\.$/)
  at.run('config', 'alias.st', 'status')
  expect(await commit()).toBe(`${plain} ${CODE_OWN_PROGRAMS}`)
  // Another refusal stays as it is.
  at.run('config', 'core.x', '1')
  expect(await refusal(at.git.stage(at.folder, { head: null, files: [] }))).not.toContain(
    CODE_OWN_PROGRAMS,
  )
})
