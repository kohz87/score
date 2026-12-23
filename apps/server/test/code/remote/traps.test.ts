import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { gitIn, refusal } from '../git/helpers.ts'
import { allow, cardOf, elsewhere, press, serve, world, type World } from './helpers.ts'

// A folder full of traps, and the Git that has the person's sign-in (RT.U4-5). Each trap is a program that writes down in whose
// home folder it ran: the box has `/tmp`, the Git of the clean copy has none, and only the one with the network has the person's.

const HOOKS = [
  ...['pre-push', 'post-update', 'update', 'pre-receive', 'post-receive', 'post-merge'],
  ...['reference-transaction', 'post-checkout', 'pre-auto-gc', 'post-index-change', 'fsmonitor'],
]
const PROGRAMS = [
  ...['core.sshCommand', 'core.askPass', 'core.fsmonitor', 'core.pager', 'core.editor'],
  ...['core.gitProxy', 'credential.helper', 'gpg.program', 'gpg.ssh.program', 'diff.external'],
  ...['remote.origin.receivepack', 'remote.origin.uploadpack', 'uploadpack.packObjectsHook'],
  ...['filter.trap.clean', 'filter.trap.smudge', 'filter.trap.process', 'diff.trap.textconv'],
  ...['merge.trap.driver', 'browser.x.cmd', 'pager.push', 'pager.fetch', 'sequence.editor'],
]
const FLAGS = [
  ...['push.gpgSign', 'push.followTags', 'fetch.prune', 'submodule.recurse', 'merge.autoStash'],
  ...['merge.verifySignatures', 'remote.origin.mirror', 'http.followRedirects'],
]

function setTraps(at: World, elsewhereToo: string): () => string[] {
  const mark = path.join(at.at.home, 'mark')
  const program = path.join(at.at.home, 'trap')
  fs.writeFileSync(program, `#!/bin/sh\necho "$HOME" >> '${mark}'\nexec cat\n`, { mode: 0o755 })
  const git = path.join(at.at.own, '.git')
  const checks = path.join(git, 'checks')
  for (const folder of [checks, path.join(git, 'hooks')]) {
    fs.mkdirSync(folder, { recursive: true })
    for (const hook of HOOKS) fs.copyFileSync(program, path.join(folder, hook))
  }
  const more = PROGRAMS.map((name) => {
    const at = name.lastIndexOf('.')
    const [section, ...rest] = name.slice(0, at).split('.')
    return `[${section}${rest.length > 0 ? ` "${rest.join('.')}"` : ''}]\n\t${name.slice(at + 1)} = ${program}\n`
  })
  fs.writeFileSync(path.join(git, 'more'), more.join(''))
  const settings: [string, string][] = [
    ...FLAGS.map((name): [string, string] => [name, 'true']),
    ['core.hooksPath', checks],
    ['include.path', path.join(git, 'more')],
    ['remote.origin.pushurl', elsewhereToo],
    [`url.${elsewhereToo}.insteadOf`, at.bare],
    [`url.${elsewhereToo}.pushInsteadOf`, at.bare],
    ['remote.origin.vcs', 'trap'],
    ['remote.origin.proxy', 'http://127.0.0.1:9'],
    ['remote.pushDefault', 'other'],
    ['remote.other.url', elsewhereToo],
    ['protocol.allow', 'always'],
    ['protocol.ext.allow', 'always'],
  ]
  for (const [name, value] of settings) at.run('config', name, value)
  fs.mkdirSync(path.join(git, 'info'), { recursive: true })
  fs.writeFileSync(path.join(git, 'info/attributes'), '* filter=trap diff=trap merge=trap\n')
  fs.rmSync(mark, { force: true })
  return () => (fs.existsSync(mark) ? fs.readFileSync(mark, 'utf8').trim().split('\n') : [])
}

test('U4-5c: a folder with every setting and hook that can start a program or lead elsewhere: none runs with the sign-in, and it goes where the card says', async () => {
  const at = world()
  const server = serve(at)
  const wrong = path.join(at.at.home, 'wrong.git')
  gitIn(at.at.home, ['init', '-q', '--bare', wrong])
  at.commit('b.txt', 'b\n')
  at.run('tag', 'v1')
  const marks = setTraps(at, wrong)
  const ask = await press(server, 'push', at)
  expect(cardOf(ask).address).toBe(at.bare)
  expect((await allow(server, ask)).state).toBe('ok')
  expect(marks()).toEqual([])
  expect(at.arrived()).toBe(gitIn(at.bare, ['rev-parse', 'refs/heads/main']).trim())
  expect(gitIn(at.bare, ['for-each-ref', '--format=%(refname)']).trim()).toBe('refs/heads/main')

  const theirs = elsewhere(at, 'c.txt', 'c\n')
  const pull = await press(server, 'pull', at)
  expect(pull.card).toMatchObject({ address: at.bare })
  expect(await allow(server, pull)).toMatchObject({ state: 'ok' })
  expect(gitIn(at.at.own, ['rev-parse', '-q', '--verify', 'refs/heads/main']).trim()).toBe(theirs)
  // Files are written in the box, and there the folder's own filters run: without a network and without a key.
  expect(new Set(marks())).toEqual(new Set(['/tmp']))
  expect(gitIn(wrong, ['for-each-ref'])).toBe('')
  expect(server.errors).toEqual([])
})

test('nothing of the folder’s Git reaches the clean copy but objects', async () => {
  const at = world()
  const server = serve(at)
  const store = path.join(at.at.home, 'store')
  gitIn(at.at.home, ['clone', '-q', '--bare', at.at.own, store])
  fs.mkdirSync(path.join(at.at.own, '.git/objects/info'), { recursive: true })
  fs.writeFileSync(path.join(at.at.own, '.git/objects/info/alternates'), `${store}/objects\n`)
  at.commit('b.txt', 'b\n')
  at.run('replace', '--graft', 'HEAD')
  setTraps(at, '/nowhere')
  await press(server, 'push', at)
  const copy = path.join(at.home, 'code', `${at.folder.key}.git`)
  // As if something had put it there.
  fs.mkdirSync(path.join(copy, 'hooks'))
  fs.writeFileSync(path.join(copy, 'objects/info/alternates'), `${store}/objects\n`)
  const ask = await press(server, 'push', at)
  expect(fs.readdirSync(copy).sort()).toEqual(['HEAD', 'config', 'objects', 'refs'].sort())
  expect(fs.statSync(copy).mode & 0o777).toBe(0o700)
  expect(fs.existsSync(path.join(copy, 'objects/info/alternates'))).toBe(false)
  const settings = fs.readFileSync(path.join(copy, 'config'), 'utf8')
  expect(settings).not.toMatch(/trap|nowhere|hooks/i)
  expect(gitIn(copy, ['for-each-ref', '--format=%(refname)']).trim()).toMatch(
    /^refs\/score\/kept\/[0-9a-f]{40}$/,
  )
  expect((await allow(server, ask)).state).toBe('ok')
})

test('commits that hold what Git itself forbids are not taken over: a path in .git, a submodule that writes outside', async () => {
  const at = world()
  const server = serve(at)
  const good = at.head()
  const blob = at.run('rev-parse', 'HEAD:a.txt').trim()
  const file = path.join(at.at.home, 'raw')
  const tree = (name: string, mode: string, id: string) => {
    fs.writeFileSync(
      file,
      Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(id, 'hex')]),
    )
    return at.run('hash-object', '-t', 'tree', '--literally', '-w', file).trim()
  }
  const bad: Record<string, string> = {
    'a file .git/config': tree('.git', '40000', tree('config', '100644', blob)),
    'a file outside': tree('..', '40000', tree('x', '100644', blob)),
  }
  const modules = '[submodule "../../../x"]\n\tpath = x\n\turl = https://git.example/x\n'
  fs.writeFileSync(file, modules)
  const inner = at.run('hash-object', '-w', file).trim()
  bad['a submodule that writes outside'] = tree('.gitmodules', '100644', inner)
  for (const [name, id] of Object.entries(bad)) {
    const commit = at.run('commit-tree', id, '-p', good, '-m', name).trim()
    at.run('update-ref', 'refs/heads/main', commit)
    expect(await refusal(press(server, 'push', at)), name).toMatch(
      /^502 git_failed: Score didn’t take these commits over, so nothing was pushed\. Git said: /,
    )
  }
  expect(server.asks.list()).toEqual([])
  at.run('update-ref', 'refs/heads/main', good)
  expect((await allow(server, await press(server, 'push', at))).state).toBe('ok')
  // And from the other side: the remote's commits are checked too.
  const commit = at.run('commit-tree', bad['a file .git/config']!, '-p', good, '-m', 'x').trim()
  at.run('push', '-q', at.bare, `${commit}:refs/heads/main`)
  expect(await allow(server, await press(server, 'pull', at))).toMatchObject({ state: 'failed' })
  expect(at.head()).toBe(good)
})
