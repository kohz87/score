import { CODE_OWN_PROGRAMS } from '@score/contract'
import { expect, test } from 'vitest'
import { gitIn } from '../git/helpers.ts'
import { allow, cardOf, press, serve, world } from './helpers.ts'

// What a card says of its address: whether a person said yes to it before, for this (U4-11i), and whether Score has ever seen
// a commit of it (U4-11c, U4-11d).

test('U4-11i: a yes to a pull doesn’t make the address known for a push; one to a push does, for both', async () => {
  const at = world()
  const server = serve(at)
  at.run('push', '-q', at.bare, 'main')
  expect((await press(server, 'pull', at)).card).toMatchObject({ addressIsNew: true })
  await allow(server, await press(server, 'pull', at))
  expect((await press(server, 'pull', at)).card).toMatchObject({ addressIsNew: false })
  at.commit('b.txt', 'b\n')
  const push = await press(server, 'push', at)
  expect(cardOf(push).addressIsNew).toBe(true)
  await allow(server, push)
  at.commit('c.txt', 'c\n')
  expect(cardOf(await press(server, 'push', at)).addressIsNew).toBe(false)
  expect((await press(server, 'pull', at)).card).toMatchObject({ addressIsNew: false })
})

test('U4-11i: a yes from before the two were told apart counts as what its question was, and else as one to a pull', async () => {
  const at = world()
  const server = serve(at)
  const { sqlite } = at.at.db
  await allow(server, await press(server, 'push', at))
  sqlite.exec("DELETE FROM meta WHERE key LIKE 'code.pushed.%'")
  at.commit('b.txt', 'b\n')
  expect(cardOf(await press(server, 'push', at)).addressIsNew).toBe(false)
  // The question is gone after 30 days; the row of the address stays.
  sqlite.exec("DELETE FROM code_asks WHERE state = 'used'")
  at.commit('c.txt', 'c\n')
  expect(cardOf(await press(server, 'push', at)).addressIsNew).toBe(true)
  expect((await press(server, 'pull', at)).card).toMatchObject({ addressIsNew: false })
})

test('U4-11c: until Score has seen the address the card says so, and a Pull is offered where it tells them apart', async () => {
  const at = world()
  const server = serve(at)
  const card = async () => {
    const { unseen, pullFirst, commits } = cardOf(await press(server, 'push', at))
    return { unseen, pullFirst, commits: commits.length }
  }
  // The folder doesn't know this branch there: perhaps there is nothing to pull.
  expect(await card()).toEqual({ unseen: true, pullFirst: false, commits: 1 })
  at.run('push', '-q', at.bare, 'main')
  at.run('update-ref', 'refs/remotes/origin/main', 'HEAD')
  at.commit('b.txt', 'b\n')
  expect(await card()).toEqual({ unseen: true, pullFirst: true, commits: 2 })
  await allow(server, await press(server, 'pull', at))
  expect(await card()).toEqual({ unseen: false, pullFirst: false, commits: 1 })
})

test('U4-11d: too many commits: “Press Pull here once, then Push.”, and that is enough; a terminal only where it can’t be', async () => {
  const at = world()
  const server = serve(at)
  const many = (from: string) => {
    const lines = Array.from({ length: 1005 }, (_, n) =>
      [
        'commit refs/heads/main',
        'committer b <b@example.com> 1700000000 +0000',
        `data ${`n${n}`.length}`,
        `n${n}`,
        n === 0 ? `from ${from}\n` : '',
      ].join('\n'),
    )
    gitIn(at.at.own, ['fast-import', '--quiet', '--force'], lines.join('\n'))
  }
  many(at.head())
  at.run('push', '-q', at.bare, 'main')
  at.run('update-ref', 'refs/remotes/origin/main', 'HEAD')
  const id = at.commit('new.txt', 'x\n')
  const refused = () => press(server, 'push', at).then(() => '', (error: Error) => error.message) // prettier-ignore
  expect(await refused()).toBe(
    'There are more than 1,000 commits that Score hasn’t seen at this address yet. Press Pull here once, then Push.',
  )
  expect((await allow(server, await press(server, 'pull', at))).state).toBe('ok')
  expect(cardOf(await press(server, 'push', at)).commits.map((one) => one.id)).toEqual([id])
  // The person's settings send a push elsewhere, where a Pull never looks: only then their own terminal.
  gitIn(at.at.home, ['init', '-q', '--bare', `${at.bare}-2`])
  gitIn(at.person, ['config', '--file', `${at.person}/.gitconfig`, `url.${at.bare}-2.pushInsteadOf`, at.bare]) // prettier-ignore
  expect(await refused()).toMatch(/ Push these from your own terminal\.$/)
  // And there the repository's own programs would run.
  at.run('config', 'alias.st', 'status')
  expect(await refused()).toMatch(
    new RegExp(`terminal\\. ${CODE_OWN_PROGRAMS.replaceAll('.', '\\.')}$`),
  )
}, 60_000)

test('U4-11e: the card names the programs beside large files, which need the person’s own terminal', async () => {
  const at = world()
  const server = serve(at)
  const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 5\n`
  at.commit('.gitattributes', '*.bin filter=lfs\n')
  at.commit('big.bin', pointer)
  const card = async () => {
    const { largeFiles, ownPrograms } = cardOf(await press(server, 'push', at))
    return { largeFiles, ownPrograms }
  }
  expect(await card()).toEqual({ largeFiles: true, ownPrograms: false })
  at.run('config', 'filter.lfs.process', 'git-lfs filter-process')
  expect(await card()).toEqual({ largeFiles: true, ownPrograms: true })
})

test('U4-11b: a branch whose name isn’t ASCII is pushed to the remote it follows', async () => {
  const at = world()
  const server = serve(at)
  gitIn(at.at.home, ['init', '-q', '--bare', `${at.bare}-up`])
  at.run('checkout', '-q', '-b', 'größe')
  at.run('remote', 'add', 'up', `${at.bare}-up`)
  at.run('config', 'branch.größe.remote', 'up')
  expect(cardOf(await press(server, 'push', at, 'größe')).address).toBe(`${at.bare}-up`)
})
