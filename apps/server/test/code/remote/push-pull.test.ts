import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { refusal } from '../git/helpers.ts'
import { allow, askNow, cardOf, elsewhere, ended, press, serve, world } from './helpers.ts'

// RT.U4-5: the whole way of a push and of a pull.

test('a push: the card, nothing before the answer, then exactly that, and 0 commits to push', async () => {
  const at = world()
  const server = serve(at)
  const first = at.head()
  at.run('config', 'branch.main.remote', 'origin')
  at.run('config', 'branch.main.merge', 'refs/heads/main')
  const second = at.commit('src/b.txt', 'b\n', 'Second')
  const ask = await press(server, 'push', at)
  expect(ask).toMatchObject({ kind: 'push', state: 'open', result: null })
  expect(ask.card).toEqual({
    ...{ address: at.bare, addressIsNew: true, branch: 'main', files: 2, keys: [] },
    ...{ searchedAll: true, largeFiles: false },
    ...{ unseen: true, pullFirst: false, ownPrograms: false },
    commits: [
      { id: second, subject: 'Second' },
      { id: first, subject: 'First' },
    ],
  })
  expect(at.arrived()).toBeNull()
  // Nothing of the way out stays behind.
  expect(fs.existsSync(path.join(at.at.own, '.git/score-transfer'))).toBe(true)
  expect(fs.readdirSync(path.join(at.at.own, '.git/score-transfer'))).toEqual([])
  expect(fs.readdirSync(path.join(at.home, 'code/transfer'))).toEqual([])

  const result = await allow(server, ask)
  expect(result.state).toBe('ok')
  expect(result.text).toMatch(/^Pushed to “main”\.\n/)
  expect(at.arrived()).toBe(second)
  expect(askNow(server, ask.id).state).toBe('used')
  expect(at.run('rev-list', '--count', '@{upstream}..HEAD').trim()).toBe('0')
  await expect(server.asks.answer(ask.id, 'allow', ask.digest)).rejects.toThrow(/already/)

  const third = at.commit('a.txt', 'aa\n', 'Third')
  const next = cardOf(await press(server, 'push', at))
  expect(next).toMatchObject({ addressIsNew: false, files: 1, commits: [{ id: third }] })
  expect(next.commits).toHaveLength(1)
  expect(server.errors).toEqual([])
  expect(server.told).toEqual([at.folder.key])
})

test('a first push of a new branch: the folder follows it from then on, and what it follows already stays', async () => {
  const at = world()
  const server = serve(at)
  const follows = (branch: string) => {
    const of = (name: string) => at.run('config', '--get', `branch.${branch}.${name}`).trim()
    return `${of('remote')} ${of('merge')}`
  }
  const ahead = async () =>
    Number(/# branch\.ab \+(\d+)/.exec(at.run('status', '--porcelain=v2', '--branch'))?.[1])
  expect(await ahead()).toBeNaN()
  await allow(server, await press(server, 'push', at))
  expect([follows('main'), await ahead()]).toEqual(['origin refs/heads/main', 0])
  at.commit('b.txt', 'b\n')
  expect(await ahead()).toBe(1)

  // A name that isn't ASCII, with a dot in it; and one half of the setting is there.
  at.run('checkout', '-q', '-b', 'größe.1/x')
  at.run('config', 'branch.größe.1/x.remote', 'gone')
  const ask = await press(server, 'push', at, 'größe.1/x')
  expect((await allow(server, ask)).text).not.toMatch(/doesn’t know/)
  const name = Buffer.from('größe.1/x').toString('latin1')
  expect([follows('größe.1/x'), await ahead()]).toEqual([`origin refs/heads/${name}`, 0])
  expect(await allow(server, await press(server, 'pull', at, 'größe.1/x'))).toEqual({
    ...{ state: 'ok', text: 'There was nothing new to pull.' },
  })

  at.run('checkout', '-q', '-b', 'feed', '--track', 'origin/main')
  expect((await allow(server, await press(server, 'push', at, 'feed'))).state).toBe('ok')
  expect(follows('feed')).toBe('origin refs/heads/main')
  expect(server.errors).toEqual([])
})

test('the remote is ahead: nothing is pushed; after a pull it goes, and both sides changed is said and touches nothing', async () => {
  const at = world()
  const server = serve(at)
  await allow(server, await press(server, 'push', at))
  const theirs = elsewhere(at, 'theirs.txt', 'x\n')
  const mine = at.commit('mine.txt', 'x\n')
  const refused = await allow(server, await press(server, 'push', at))
  expect(refused.state).toBe('failed')
  expect(refused.text).toMatch(/^The remote has commits on “main” .* Pull first\./)
  expect(at.arrived()).toBe(theirs)

  const both = await allow(server, await press(server, 'pull', at))
  expect(both).toEqual({
    ...{ state: 'failed' },
    text: 'Both sides changed. Ask an agent to bring them together, then push.',
  })
  expect(at.head()).toBe(mine)
  expect(at.run('status', '--porcelain')).toBe('')
  // The commits are here for the agent, whose box has no network.
  expect(at.run('rev-parse', 'refs/remotes/origin/main').trim()).toBe(theirs)
  at.run('merge', '-q', '-m', 'Together', 'origin/main')
  const card = await press(server, 'push', at)
  expect(cardOf(card).commits.map(({ subject }) => subject)).toEqual([
    'Together',
    'Change mine.txt',
  ])
  expect((await allow(server, card)).state).toBe('ok')
  expect(at.arrived()).toBe(at.head())
})

test('a pull moves the branch forward with its files, once; with uncommitted changes in the way it changes nothing', async () => {
  const at = world()
  const server = serve(at)
  await allow(server, await press(server, 'push', at))
  elsewhere(at, 'a.txt', 'theirs\n')
  at.put('a.txt', 'mine, not committed\n')
  const before = at.head()
  const way = await allow(server, await press(server, 'pull', at))
  expect(way).toMatchObject({
    state: 'failed',
    text: expect.stringMatching(/^The new commits would overwrite/),
  })
  expect([at.head(), fs.readFileSync(path.join(at.at.own, 'a.txt'), 'utf8')]).toEqual([
    before,
    'mine, not committed\n',
  ])
  at.run('checkout', '-q', 'a.txt')
  // An agent's setting must not make something else of it.
  at.run('config', 'branch.main.mergeOptions', '--squash --no-commit')
  at.run('config', 'merge.autoStash', 'true')
  const ask = await press(server, 'pull', at)
  expect(ask.card).toEqual({ address: at.bare, addressIsNew: false, branch: 'main' })
  expect(await allow(server, ask)).toEqual({ state: 'ok', text: 'Pulled “main”.' })
  expect(at.head()).toBe(at.arrived())
  expect(at.run('status', '--porcelain')).toBe('')
  expect(fs.readFileSync(path.join(at.at.own, 'a.txt'), 'utf8')).toBe('theirs\n')
  expect(await allow(server, await press(server, 'pull', at))).toEqual({
    state: 'ok',
    text: 'There was nothing new to pull.',
  })
  expect(server.errors).toEqual([])
})

test('a folder without a commit can pull, and a branch the remote doesn’t have is said', async () => {
  const at = world()
  const server = serve(at)
  await allow(server, await press(server, 'push', at))
  const none = await allow(server, await press(server, 'push', at))
  expect(none).toMatchObject({
    state: 'ok',
    text: expect.stringMatching(/^The remote had all of it already/),
  })
  fs.rmSync(path.join(at.at.own, '.git'), { recursive: true })
  fs.rmSync(path.join(at.at.own, 'a.txt'))
  at.run('init', '-q', '-b', 'main')
  at.run('remote', 'add', 'origin', at.bare)
  const ask = await server.remote.pull(at.folder, { head: null, branch: 'main' })
  expect((await allow(server, ask)).state).toBe('ok')
  expect(at.head()).toBe(at.arrived())
  at.run('checkout', '-q', '-b', 'feed')
  const missing = await allow(server, await press(server, 'pull', at, 'feed'))
  expect(missing).toMatchObject({
    state: 'failed',
    text: expect.stringMatching(/^The remote has no branch “feed” yet\./),
  })
  // A new branch at an old commit is still a push of something.
  const branch = await press(server, 'push', at, 'feed')
  expect(cardOf(branch).commits).toHaveLength(1)
  expect((await allow(server, branch)).state).toBe('ok')
  expect(at.arrived('feed')).toBe(at.head())
})

test('what can’t be asked: no remote, an address with a password, another form, an old head, no commit, a shallow folder, a bad branch', async () => {
  const at = world()
  const server = serve(at)
  const push = (head: string | null = at.head(), branch = 'main') =>
    refusal(server.remote.push(at.folder, { head, branch }))
  expect(await push(null)).toMatch(/^409 .*Nothing was committed/)
  expect(await push('0'.repeat(40))).toMatch(/^409 .*changed since you looked/)
  expect(await push(at.head(), 'a..b')).toMatch(/^400 /)
  expect(await push(at.head(), 'nothing')).toMatch(/^409 .*changed since you looked/)
  for (const [address, said] of [
    ['https://me:hunter2@git.example/a.git', /password in it/],
    ['ext::sh -c touch% x', /addresses like/],
    ['--upload-pack=x', /addresses like/],
  ] as const) {
    at.run('config', 'remote.origin.url', address)
    const answer = await push()
    expect(answer).toMatch(said)
    expect(answer).not.toMatch(/hunter2/)
    expect(await refusal(press(server, 'pull', at))).toMatch(said)
  }
  at.run('remote', 'remove', 'origin')
  expect(await push()).toMatch(/^409 .*has no remote/)
  fs.writeFileSync(path.join(at.at.own, '.git/shallow'), `${at.head()}\n`)
  expect(await push()).toMatch(/^409 .*newest part of the history/)
  expect(server.asks.list()).toEqual([])
  expect(server.errors).toEqual([])
})

test('an "Allow" that comes while Score is being stopped starts nothing, and the question stays open', async () => {
  const at = world()
  const server = serve(at)
  const ask = await press(server, 'push', at)
  await server.remote.close()
  await expect(server.asks.answer(ask.id, 'allow', ask.digest)).rejects.toThrow(/being stopped/)
  expect(askNow(server, ask.id)).toMatchObject({ state: 'open', result: null })
  expect(at.arrived()).toBeNull()
})

test('refused, or the server ends while it runs: nothing goes, or the person is told to look', async () => {
  const at = world()
  const server = serve(at)
  const no = await press(server, 'push', at)
  await server.asks.answer(no.id, 'refuse', no.digest)
  expect(at.arrived()).toBeNull()
  // The remote takes its time.
  fs.writeFileSync(path.join(at.bare, 'hooks/pre-receive'), '#!/bin/sh\nsleep 60\n', {
    mode: 0o755,
  })
  const ask = await press(server, 'push', at)
  await server.asks.answer(ask.id, 'allow', ask.digest)
  expect(await refusal(press(server, 'push', at))).toMatch(/^409 .*still running/)
  await new Promise((resolve) => setTimeout(resolve, 300))
  await server.remote.close()
  const result = await ended(server, ask.id)
  expect(result.state).toBe('unknown')
  expect(result.text).toMatch(
    /^Score was stopped while it pushed\. Look at the remote before you push again\./,
  )
  expect(await refusal(press(server, 'push', at))).toMatch(/being stopped/)
})
