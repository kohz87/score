import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { createGoalGit } from '../../../src/code/git-setup/goal-git.ts'
import { NO_CHOICES } from '../../../src/code/git-setup/look-folder.ts'
import { insertRow } from '../../db-helpers.ts'
import { gitIn } from '../git/helpers.ts'
import { NOW, storeProject } from '../helpers.ts'
import { newFolder } from './helpers.ts'

// Decisions 257 and 258 together, with real Git: in a room the folder of a goal is the room's, else that of whoever starts. What the
// person was shown of one folder never sets up Git in another.

/** builder and helper are in the room and guest isn't; each has a folder with the same file in it. */
function room() {
  const made = { root: '' }
  const all = newFolder({ isMade: async (root) => root === made.root })
  const { at, root, setup } = all
  const { db } = at
  const folders: Record<string, string> = { builder: root }
  for (const id of ['builder', 'helper', 'guest']) {
    const folder = (folders[id] ??= path.join(at.home, id))
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(folder, 'a.ts'), 'a\n')
    at.team.set(id, { cwd: folder, engine: 'codex', asked: 0 })
    insertRow(db.sqlite, 'coding_agents', {
      ...{ id, name: id, runtime: 'codex', workspace: folder, permission: 'workspace-write' },
      ...{ color: '#000000', shape: 'ball', created_at: NOW },
    })
  }
  insertRow(db.sqlite, 'rooms', {
    ...{ id: 'room', name: 'Room', kind: 'room', members: '["builder","helper"]' },
    ...{ created_at: NOW, updated_at: NOW },
  })
  const jobId = String(db.sqlite.prepare("SELECT id FROM jobs WHERE room_id = 'room'").get()!['id'])
  const place = createGoalGit(db, setup)
  return {
    ...{ all, folders, place, made },
    chat: (agentId: string) => ({ jobId, agentId }),
    look: async (agentId: string) => place.look({ jobId, agentId }, NO_CHOICES),
    has: (folder: string) => fs.existsSync(path.join(folder, '.git')),
    use(folder: string) {
      storeProject(db, 'rooms-own', folder, ['builder'])
      db.sqlite.prepare("UPDATE rooms SET workspace_id = 'rooms-own' WHERE id = 'room'").run()
    },
  }
}

test('without a folder of the room it is the one of who starts, and each has its own Git', async () => {
  const { place, chat, look, has, folders } = room()
  const [one, two] = [await look('builder'), await look('helper')]
  expect([one.folder, two.folder]).toEqual(['~/own', '~/helper'])
  // The files are the same ones, and yet what was shown is another folder.
  expect(two.names).toEqual(one.names)
  expect(await place.setUp(chat('helper'), one.seen, NO_CHOICES)).toEqual({ state: 'changed', look: two }) // prettier-ignore
  expect([has(folders['builder']!), has(folders['helper']!)]).toEqual([false, false])
  expect(await place.setUp(chat('builder'), one.seen, NO_CHOICES)).toMatchObject({ state: 'set' })
  expect(await place.stateOf(chat('builder'))).toEqual({ state: 'ready' })
  expect(await place.stateOf(chat('helper'))).toEqual({ state: 'none' })
  expect(has(folders['helper']!)).toBe(false)
})

test('the room got a folder while the window was open: nothing is set up, and that one is shown, for an agent from outside too', async () => {
  const { place, chat, look, has, folders, use, all } = room()
  const { seen } = await look('guest')
  const shared = path.join(all.at.home, 'shared')
  fs.mkdirSync(shared)
  fs.writeFileSync(path.join(shared, 'a.ts'), 'a\n')
  use(shared)
  expect(await place.setUp(chat('guest'), seen, NO_CHOICES)).toMatchObject({ state: 'changed', look: { folder: '~/shared' } }) // prettier-ignore
  expect([has(shared), has(folders['guest']!)]).toEqual([false, false])
  const now = await look('guest')
  expect(await place.setUp(chat('builder'), now.seen, NO_CHOICES)).toMatchObject({ state: 'set' })
  for (const agent of ['builder', 'helper', 'guest'])
    expect(await place.stateOf(chat(agent)), agent).toEqual({ state: 'ready' })
  expect(has(folders['guest']!)).toBe(false)
  expect(gitIn(shared, ['log', '--format=%s']).trim()).toBe('First version, saved by Score')
})

test('a folder that Score made for the room has its Git with the first question, whoever starts', async () => {
  const { place, chat, has, folders, use, made, all } = room()
  made.root = path.join(all.at.home, 'made')
  fs.mkdirSync(made.root)
  use(made.root)
  expect(await place.stateOf(chat('guest'))).toEqual({ state: 'made' })
  expect(has(made.root)).toBe(true)
  expect(await place.stateOf(chat('builder'))).toEqual({ state: 'made' })
  expect(Object.values(folders).some(has)).toBe(false)
})
