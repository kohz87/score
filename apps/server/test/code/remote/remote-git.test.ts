import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, expect, test } from 'vitest'
import { fetchProblem, gitWords, pushResult } from '../../../src/code/remote/how-it-ended.ts'
import { createRemoteGit, NETWORK_MS } from '../../../src/code/remote/remote-git.ts'
import { dir } from '../../db-helpers.ts'
import { MadeUpClock } from '../../score/docker-made-up.ts'
import { allow, press, serve, world } from './helpers.ts'

// The Git that has the sign-in: what it is given, and every way it can end.

const servers: http.Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
})
/** A server of the test on this computer. */
async function listen(answer: http.RequestListener): Promise<string> {
  const server = http.createServer(answer)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/** Another program in the place of `git`, or of `ssh`. */
function programs(texts: Record<string, string>) {
  const bin = path.join(dir, 'bin')
  fs.mkdirSync(bin, { recursive: true })
  for (const [name, text] of Object.entries(texts))
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 })
  const clock = new MadeUpClock()
  const person = { HOME: path.join(dir, 'person'), PATH: `${bin}:/usr/bin:/bin` }
  const home = path.join(dir, 'score')
  const copy = path.join(home, 'code', 'x.git')
  fs.mkdirSync(person.HOME, { recursive: true })
  fs.mkdirSync(copy, { recursive: true })
  const git = (more: object = {}) =>
    createRemoteGit({ home, clock, person: { ...person, ...more } })
  return { clock, copy, git, bin, home, person }
}
const never = () => new AbortController().signal
const gone = async (pid: number) => {
  for (let n = 0; n < 400; n += 1) {
    try {
      // One that waits for its parent to look is over too.
      if (/^State:\tZ/m.test(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))) return true
    } catch {
      return true
    }
    await wait(5)
  }
  return false
}

test('two kinds of call: one without the person’s settings and sign-in and only for files, one with them and only for https and ssh', async () => {
  const { git, copy, home, person } = programs({
    git: 'env; for a in "$@"; do echo "arg $a"; done',
  })
  const both = git({ SSH_AUTH_SOCK: '/agent' })
  const read = async (end: Promise<{ out: Buffer }>) => (await end).out.toString().trim().split('\n').filter((line) => !/^(?:PWD|SHLVL|_|OLDPWD)=/.test(line)) // prettier-ignore
  const local = await read(both.local(copy, ['x', '--y z']))
  const network = await read(both.network(copy, ['push'], never()))
  const same = ['GIT_ALLOC_LIMIT=600m', 'GIT_ASKPASS=/bin/false', 'GIT_NO_LAZY_FETCH=1', 'GIT_NO_REPLACE_OBJECTS=1', 'GIT_TERMINAL_PROMPT=0', 'LANG=C', 'LC_ALL=C', `PATH=${person.PATH}`] // prettier-ignore
  const env = (lines: string[]) => lines.filter((line) => !line.startsWith('arg ')).sort()
  expect(env(local)).toEqual(
    [...same, 'HOME=/nonexistent', 'GIT_ALLOW_PROTOCOL=file', 'GIT_ATTR_NOSYSTEM=1', 'GIT_CONFIG_GLOBAL=/dev/null', 'GIT_CONFIG_NOSYSTEM=1'].sort(), // prettier-ignore
  )
  const ssh = path.join(home, 'code/bin/ssh')
  expect(env(network)).toEqual(
    [...same, `HOME=${person.HOME}`, 'GIT_ALLOW_PROTOCOL=https:ssh', 'SSH_AUTH_SOCK=/agent', `GIT_SSH=${ssh}`].sort(), // prettier-ignore
  )
  for (const lines of [local, network]) {
    expect(lines).toContain(`arg --git-dir=${copy}`)
    for (const wanted of [
      'http.followRedirects=false',
      'submodule.recurse=false',
      'push.recurseSubmodules=no',
      'core.hooksPath=/dev/null',
      'transfer.fsckObjects=true',
      'fetch.unpackLimit=1',
    ])
      // prettier-ignore
      expect(lines).toContain(`arg ${wanted}`)
  }
  expect(local.slice(-2)).toEqual(['arg x', 'arg --y z'])
  expect(await read(both.local(copy, ['x'], { lists: true }))).toContain('GIT_ALLOC_LIMIT=8m')
})

test('SSH asks nothing, and an unknown host or no sign-in is a sentence, not a yes', async () => {
  const log = path.join(dir, 'ssh.log')
  const said = 'Host key verification failed.'
  const { git, copy, bin } = programs({
    ssh: `echo "$@" >> '${log}'; cat '${dir}/said' >&2; exit 255`,
  })
  fs.writeFileSync(path.join(dir, 'said'), `${said}\n`)
  const real = git()
  expect((await real.local(copy, ['init', '--quiet', '--bare', copy])).code).toBe(0)
  const push = () => real.network(copy, ['push', '--porcelain', '--', 'git@git.example:a.git', ':refs/heads/main'], never()) // prettier-ignore
  const end = await push()
  expect(fs.readFileSync(log, 'utf8')).toMatch(
    /^-o BatchMode=yes .*git@git\.example git-receive-pack 'a\.git'$/m,
  )
  expect(pushResult(end, 'main')).toEqual({
    ...{ state: 'failed' },
    text: expect.stringMatching(
      /^This computer doesn’t know this host yet\. .* then press Push again\.\nHost key/,
    ),
  })
  fs.writeFileSync(path.join(dir, 'said'), 'git@git.example: Permission denied (publickey).\n')
  expect(pushResult(await push(), 'main').text).toMatch(
    /^Sign in to Git in your own terminal once, then press Push again\./,
  )
  // The person's own choice of a program stays in force.
  fs.writeFileSync(path.join(bin, 'mine'), `#!/bin/sh\necho mine >> '${log}'\nexit 1\n`, {
    mode: 0o755,
  })
  fs.writeFileSync(path.join(dir, 'person/.gitconfig'), `[core]\n\tsshCommand = ${bin}/mine\n`)
  await push()
  expect(fs.readFileSync(log, 'utf8')).toMatch(/mine$/m)
  // Without the parameter of the tests a folder on this disk is no remote.
  const file = await real.network(
    copy,
    ['push', '--porcelain', '--', dir, ':refs/heads/main'],
    never(),
  )
  expect(pushResult(file, 'main')).toMatchObject({ state: 'failed' })
  expect(file.err.toString()).toMatch(/transport 'file' not allowed/)
})

test('one that hangs is ended after 2 minutes with all it started, also when it doesn’t listen', async () => {
  const { git, copy, clock } = programs({
    git: `trap '' TERM; sh -c 'trap "" TERM; echo $$ > "${dir}/child"; sleep 600' & echo $$ > '${dir}/pid'; wait; sleep 600`,
  })
  const work = git().network(copy, ['push'], never())
  const pid = async (name: string) => {
    for (;;) {
      const text = fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), 'utf8') : '' // prettier-ignore
      if (text.endsWith('\n')) return Number(text)
      await wait(5)
    }
  }
  const pids = [await pid('pid'), await pid('child')]
  await clock.pass(NETWORK_MS - 1)
  expect(fs.existsSync(`/proc/${pids[0]}`)).toBe(true)
  const end = await clock.until(work)
  expect(end).toMatchObject({ why: 'late', code: null })
  for (const one of pids) expect(await gone(one)).toBe(true)
  expect(pushResult(end, 'main')).toEqual({
    ...{ state: 'unknown' },
    text: 'This took longer than 2 minutes and was stopped. Look at the remote before you push again.',
  })
  expect(fetchProblem(end, 'main').state).toBe('failed')
})

test('10 MB of output with control codes and a key: cut, cleaned, and the end is still known', async () => {
  const key = ['ghp', 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF3gH5'].join('_')
  const { git, copy } = programs({
    git: `head -c 10000000 /dev/zero | tr '\\0' x >&2; printf '\\n\\033]52;c;eA==\\007\\033[31mremote: ${key} \\342\\200\\256done\\033[0m\\n' >&2; printf '*\\tabc:refs/heads/main\\t[new branch]\\nDone\\n'`,
  })
  const end = await git().network(copy, ['push'], never())
  expect(end).toMatchObject({ code: 0, why: 'ended', cut: true })
  expect(end.err.length).toBeLessThan(300_000)
  const { state, text } = pushResult(end, 'main')
  expect(state).toBe('ok')
  expect(text.length).toBeLessThan(2100)
  expect(text).toMatch(/remote: \[redacted\] done$/)
  expect(text).not.toMatch(/[^\P{Cc}\n]|\u202e/u)
})

test('Git isn’t there: nothing was done', async () => {
  const { copy, clock, home, person } = programs({})
  const git = createRemoteGit({
    home,
    clock,
    person: { ...person, PATH: path.join(dir, 'nothing') },
  })
  const end = await git.network(copy, ['push'], never())
  expect(pushResult(end, 'main')).toEqual({
    state: 'failed',
    text: 'Git didn’t start, so nothing was done.',
  })
})

test('an address that sends on is not followed; one that wants a password says where to sign in', async () => {
  const at = world()
  const server = serve(at)
  const asked: string[] = []
  const wrong = await listen((request, response) => {
    asked.push(request.url ?? '')
    response.writeHead(200).end()
  })
  const sends = await listen((request, response) => {
    response.writeHead(302, { location: `${wrong}${request.url}` }).end()
  })
  // Also when the person's own settings would follow it.
  fs.writeFileSync(
    path.join(at.person, '.gitconfig'),
    `[http]\n\tfollowRedirects = true\n[http "${sends}"]\n\tfollowRedirects = true\n`,
  )
  at.run('config', 'remote.origin.url', `${sends}/a.git`)
  const result = await allow(server, await press(server, 'push', at))
  expect(result.state).toBe('failed')
  expect(result.text).toMatch(/^This address sends on to another one/)
  expect(asked).toEqual([])

  const locked = await listen((_, response) => {
    response.writeHead(401, { 'www-authenticate': 'Basic realm="x"' }).end()
  })
  at.run('config', 'remote.origin.url', `${locked}/a.git`)
  for (const way of ['push', 'pull'] as const) {
    const { state, text } = await allow(server, await press(server, way, at))
    expect(state).toBe('failed')
    expect(text).toMatch(
      new RegExp(
        `^Sign in to Git in your own terminal once, then press ${way === 'push' ? 'Push' : 'Pull'} again\\.`,
      ),
    )
  }
})

test('the person’s own settings rewrite an address: the card shows where it really goes, and it goes there', async () => {
  const at = world()
  const server = serve(at)
  const written = 'https://git.example/app.git'
  at.run('config', 'remote.origin.url', written)
  const settings = path.join(at.person, '.gitconfig')
  fs.writeFileSync(settings, `[url "${at.bare}"]\n\tpushInsteadOf = ${written}\n`)
  const ask = await press(server, 'push', at)
  expect(ask.card).toMatchObject({ address: at.bare })
  expect((await press(server, 'pull', at)).card).toMatchObject({ address: written })
  // They change between the question and the answer: it still goes where the card says, or nowhere.
  const wrong = path.join(at.at.home, 'wrong.git')
  fs.cpSync(at.bare, wrong, { recursive: true })
  fs.writeFileSync(settings, `[url "${wrong}"]\n\tinsteadOf = ${path.dirname(at.bare)}/remote\n`)
  expect((await allow(server, ask)).state).toBe('ok')
  expect(at.arrived()).toBe(at.head())
  at.commit('b.txt', 'b\n')
  fs.writeFileSync(settings, '')
  at.run('config', 'remote.origin.url', at.bare)
  const next = await press(server, 'push', at)
  fs.writeFileSync(settings, `[url "${wrong}"]\n\tpushInsteadOf = ${at.bare}\n`)
  const result = await allow(server, next)
  expect(result).toMatchObject({
    state: 'failed',
    text: expect.stringMatching(/send this address on/),
  })
  expect(fs.existsSync(path.join(wrong, 'refs/heads/main'))).toBe(false)
  expect(at.arrived()).not.toBe(at.head())
})

test('a long line of blanks from the remote is read at once', () => {
  const start = performance.now()
  expect(gitWords(Buffer.from(`remote: x${' '.repeat(60_000)}y  \nz\t \n`))).toMatch(/z$/)
  expect(performance.now() - start).toBeLessThan(500)
})

test('an end that isn’t sure is never called failed', () => {
  const end = (out: string, err = '', code: number | null = 1) => ({
    ...{ code, why: 'ended' as const, cut: false, out: Buffer.from(out), err: Buffer.from(err) },
  })
  const line = (flag: string, what: string) =>
    end(`To x\n${flag}\tabc:refs/heads/main\t${what}\nDone\n`)
  expect(pushResult(line('!', '[remote rejected] (hook declined)'), 'main').state).toBe('failed')
  expect(pushResult(line('!', '[rejected] (fetch first)'), 'main').text).toMatch(/Pull first/)
  expect(
    pushResult(line('!', '[remote failure] (remote failed to report status)'), 'main').state,
  ).toBe('unknown')
  expect(pushResult(end('', 'fatal: the remote end hung up unexpectedly'), 'main').state).toBe(
    'unknown',
  )
  expect(pushResult(end('', '', null), 'main').state).toBe('unknown')
  // The other side can't say that nothing was sent.
  expect(pushResult(end('', 'remote: Permission denied (x)\nfatal: gone'), 'main').state).toBe(
    'unknown',
  )
  // The connection broke after it was open, whatever the words sound like.
  for (const said of [
    'Read from remote host git.example: Connection timed out\nclient_loop: send disconnect: Broken pipe\nfatal: Could not read from remote repository.',
    'error: RPC failed; curl 56 Recv failure: Connection timed out\nfatal: the remote end hung up unexpectedly',
  ])
    expect(pushResult(end('', said), 'main').state, said).toBe('unknown')
  const refused =
    'ssh: connect to host git.example port 22: Connection refused\nfatal: Could not read from remote repository.'
  expect(pushResult(end('', refused), 'main').state).toBe('failed')
  expect(pushResult({ ...line(' ', 'a..b'), code: 0 }, 'main').state).toBe('ok')
})
