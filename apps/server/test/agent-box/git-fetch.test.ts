import { existsSync, rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { repositoriesIn } from '../../src/runtimes/coding/agent-box/git-settings.ts'
import { git, person, type Person } from './box-helpers.ts'

// AB-15: the look at a repository runs outside the box, so Git may start nothing for it that the project names.

let me: Person
beforeEach(() => void (me = person()))
afterEach(() => me.end())

test('the look at what the index names fetches nothing, also where Git misses a part of it', () => {
  const [project, mark] = [me.project, me.at('fetched')]
  me.put('person/project/dir/x', 'x')
  me.put('person/project/other/y', 'y')
  git(project, 'add', '-A')
  git(project, 'commit', '-qm', 'folders')
  const settings = {
    'core.repositoryformatversion': '1',
    'extensions.partialClone': 'origin',
    'remote.origin.url': me.at('nowhere'),
    'remote.origin.promisor': 'true',
    'remote.origin.uploadpack': `touch ${mark}; false`,
  }
  for (const [name, value] of Object.entries(settings)) git(project, 'config', name, value)
  git(project, 'sparse-checkout', 'set', '--cone', '--sparse-index', 'other')
  const tree = git(project, 'rev-parse', 'HEAD:dir').trim()
  rmSync(`${project}/.git/objects/${tree.slice(0, 2)}/${tree.slice(2)}`)
  // Git by itself would fetch it, with the program that the settings name.
  git(project, 'ls-files', '--stage')
  expect(existsSync(mark)).toBe(true)
  rmSync(mark)
  expect(repositoriesIn(project, `${project}/.git`)).toEqual([])
  expect(existsSync(mark)).toBe(false)
})
