import fs from 'node:fs'
import path from 'node:path'
import { expect, test, vi } from 'vitest'
import { createCopyGit } from '../../../src/code/copies/copy-git.ts'
import { FIRST, ownPlace } from '../../../src/code/copies/copy-place.ts'
import { createGoalPlace } from '../../../src/code/copies/goal-place.ts'
import { createGitRun } from '../../../src/code/git/git-run.ts'
import { createGitSetup } from '../../../src/code/git-setup/git-setup.ts'
import { NO_CHOICES } from '../../../src/code/git-setup/look-folder.ts'
import { createGoalGit } from '../../../src/code/git-setup/goal-git.ts'
import { makeCheckSpawner } from '../../../src/runtimes/check/spawn-check.ts'
import { CHAT, copies, inCopy } from '../copies/helpers.ts'
import { NO_ROWS, refusal } from '../git/helpers.ts'

// Decision 258 from end to end with real Git: a folder without Git, the person's press, and then the goal's copy of it.

vi.setConfig({ testTimeout: 60_000 })

test('no goal begins before Git is there; after the press it works in a copy, and what was left out never gets into its commits', async () => {
  const all = copies()
  const { at, policy } = all
  const { own, folders, db, home } = at.at
  fs.rmSync(path.join(own, '.git'), { recursive: true })
  at.put('.env', 'A=1\n')
  at.put('node_modules/left/index.js', 'x\n')
  const sleep = async () => {}
  const setup = createGitSetup({
    ...{ folders, places: { home }, run: createGitRun({ sandbox: at.box, rows: NO_ROWS }) },
    home: at.home,
    workPlace: () => ownPlace(all.base, FIRST, policy),
    ...{ isMade: async () => false, author: () => null, onError: () => undefined },
  })
  const place = createGoalPlace({
    ...{ copies: all.copies, store: all.store, spawn: makeCheckSpawner(policy) },
    git: createCopyGit({ sandbox: at.box, rows: NO_ROWS, sleep, home: at.home }),
    ...{ refused: () => null, setup: createGoalGit(db, setup) },
  })
  expect(await place.look(CHAT)).toMatchObject({ notes: [], leftOut: [], git: { state: 'none' } })
  expect(await refusal(place.make(CHAT, []))).toBe('409 conflict: This folder has no Git yet, and a goal needs it to work in a copy. Press “Set up Git here” first.') // prettier-ignore
  expect(await place.git!.setUp(CHAT, (await place.git!.look(CHAT, NO_CHOICES)).seen, NO_CHOICES)).toMatchObject({ state: 'set' }) // prettier-ignore
  // What stays in the project is named, also the file with passwords.
  const uploads = { name: 'uploads/person.txt', count: 1 }
  const { git, stays } = await place.look(CHAT)
  expect(git).toEqual({ state: 'ready' })
  expect(stays!.first).toEqual(expect.arrayContaining([{ name: '.env', count: 1 }, uploads]))
  const made = await place.make(CHAT, [])
  const root = made.root!
  expect(fs.existsSync(path.join(root, '.env'))).toBe(false)
  fs.writeFileSync(path.join(root, 'new.txt'), 'x\n')
  fs.writeFileSync(path.join(root, '.env'), 'A=2\n')
  const saved = await place.save(CHAT, made, 'Round 1')
  expect(saved.files.map((file) => file.path)).toEqual(['new.txt'])
  expect(inCopy(root, 'ls-files', '.env', 'node_modules')).toBe('')
})
