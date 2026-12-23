import path from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { remoteIn } from '../../../src/code/git/git-parse.ts'
import { dir } from '../../db-helpers.ts'
import { work, type Work } from './helpers.ts'

// U4-11b: "2 to push" is counted against the place Push and Pull use, `<remote>/<branch>`, whatever the branch follows.

let made = 0
function cloned(): Work & { commit(name: string): void; at(ref: string): void } {
  const at = work(path.join(dir, `r${(made += 1)}`))
  at.run('config', 'remote.origin.url', 'https://git.example/team/app')
  at.run('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*')
  return {
    ...at,
    commit: (name) => void at.run('commit', '-q', '--allow-empty', '-m', name),
    at: (ref) => void at.run('update-ref', ref, 'HEAD'),
  }
}
const counted = async (at: Work) => {
  const { ahead, behind, atRemote } = await at.state()
  return { ahead, behind, atRemote }
}

test('U4-11b: a branch made from origin/main, pushed: nothing is left to push', async () => {
  const at = cloned()
  at.at('refs/remotes/origin/main')
  at.run('checkout', '-q', '-b', 'feature', '--track', 'origin/main')
  at.commit('One')
  at.commit('Two')
  expect(await counted(at)).toEqual({ ahead: 0, behind: 0, atRemote: false })
  at.at('refs/remotes/origin/feature')
  expect(await counted(at)).toEqual({ ahead: 0, behind: 0, atRemote: true })
})

test('U4-11b: on such a branch new commits of main are none to pull', async () => {
  const at = cloned()
  at.at('refs/remotes/origin/feature')
  at.commit('On main')
  at.at('refs/remotes/origin/main')
  at.run('checkout', '-q', '-b', 'feature', 'refs/remotes/origin/feature')
  at.run('branch', '-q', '--set-upstream-to=origin/main')
  expect(await counted(at)).toEqual({ ahead: 0, behind: 0, atRemote: true })
})

test('U4-11b: pushed without -u, and then two commits: 2 to push', async () => {
  const at = cloned()
  at.at('refs/remotes/origin/main')
  at.commit('One')
  at.commit('Two')
  expect(await counted(at)).toEqual({ ahead: 2, behind: 0, atRemote: true })
  at.run('checkout', '-q', '--orphan', 'main2')
  at.run('update-ref', 'refs/remotes/origin/main2', 'refs/heads/main')
  // Nothing was committed on it yet.
  expect(await counted(at)).toEqual({ ahead: 0, behind: 3, atRemote: true })
})

test('U4-11b: a branch that follows a second remote is counted there, though origin has one of that name', async () => {
  const at = cloned()
  at.run('config', 'remote.fork.url', 'https://git.example/me/app')
  at.at('refs/remotes/origin/main')
  at.commit('One')
  at.at('refs/remotes/fork/main')
  at.commit('Two')
  expect(await counted(at)).toEqual({ ahead: 2, behind: 0, atRemote: true })
  at.run('config', 'branch.main.remote', 'fork')
  expect(await counted(at)).toEqual({ ahead: 1, behind: 0, atRemote: true })
})

test('U4-11b: with any names of remotes and branches the count is of the place the server pushes to', async () => {
  const odd = fc.constantFrom('main', 'größe/ü', 'a.b', '-x', 'é"q', 'x\'$(id)', '日本', 'a..b', 'x*', 'HEAD', 'a/b/c') // prettier-ignore
  let counts = 0
  await fc.assert(
    fc.asyncProperty(
      fc.uniqueArray(odd, { minLength: 1, maxLength: 3 }),
      odd,
      // Mostly one of the remotes, and sometimes one that isn't there.
      fc.option(fc.oneof({ weight: 3, arbitrary: fc.nat(2) }, odd)),
      fc.nat(2),
      async (remotes, branch, chosen, more) => {
        const follows = typeof chosen === 'number' ? remotes[chosen % remotes.length]! : chosen
        const at = cloned()
        at.run('config', '--remove-section', 'remote.origin')
        for (const name of remotes) at.run('config', `remote.${name}.url`, 'https://git.example/x')
        if (branch.includes('..') || /[*]/.test(branch) || ['HEAD', '-x'].includes(branch)) return
        at.run('symbolic-ref', 'HEAD', `refs/heads/${branch}`)
        at.commit('Start')
        if (follows !== null) at.run('config', `branch.${branch}.remote`, follows)
        const settings = new Map(remotes.map((name) => [`remote.${name}.url`, 'x']))
        if (follows !== null) settings.set(`branch.${branch}.remote`, follows)
        const mine = remoteIn(settings, branch)!.name
        // Every other place has something else, so that a wrong one is seen.
        let written = false
        for (const name of remotes)
          if (name !== mine)
            try {
              at.at(`refs/remotes/${name}/${branch}`)
            } catch {
              // Git doesn't take this name.
            }
        for (let n = 0; n < more; n += 1) at.commit(`Before ${n}`)
        try {
          at.at(`refs/remotes/${mine}/${branch}`)
          written = true
        } catch {
          // So nobody can have pushed there.
        }
        at.commit('One')
        const { ahead, behind, atRemote } = await at.state()
        expect([ahead, behind, atRemote]).toEqual(written ? [1, 0, true] : [0, 0, false])
        if (written) counts += 1
      },
    ),
    { numRuns: 30 },
  )
  expect(counts).toBeGreaterThan(8)
}, 120_000)
