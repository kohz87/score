import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { goalRow } from '../../src/domain/goals/store.ts'
import { roomForGoal } from '../../src/domain/goals/work/room.ts'
import { listSharedWorkspaces } from '../../src/domain/workspaces.ts'
import { addCommand, foldersOf } from '../../src/runtimes/coding/long-work/list-store.ts'
import { appFolders } from '../../src/work-apps/settings.ts'
import { db, dir, request, setupCodingRuntime } from '../runtimes/coding-runtime-helpers.ts'
import { members, newGoal, roomWithOutsider } from './room-helpers.ts'

// Which folders an agent has through a room (decision 265): those of its rooms, never that of a goal it only helps with.

setupCodingRuntime()

const AT = '2026-12-30T00:00:00.000Z'
let room: string
let site: string
let id: string
beforeEach(async () => {
  room = await roomWithOutsider()
  site = join(dir, 'site')
  mkdirSync(site, { recursive: true })
  const made = await request('POST', '/api/workspaces', { name: 'Site', path: site })
  expect(made.statusCode, made.body).toBeLessThan(300)
  id = String(db.sqlite.prepare('SELECT id FROM workspaces').get()!['id'])
  setWorkspace(id)
})
const setWorkspace = (workspace: string | null) =>
  db.sqlite.prepare('UPDATE rooms SET workspace_id = ? WHERE id = ?').run(workspace, room)
const has = (agentId: string) => [
  foldersOf(db.sqlite, agentId).includes(site),
  appFolders(db.sqlite, agentId).includes(site),
]
const allow = (agentId: string) => () =>
  addCommand(db.sqlite, agentId, { command: 'git status', folder: site }, AT)

test('RF-3: a guest of a goal, and who left the room, don’t keep its project', async () => {
  const goal = (await newGoal(room, '/goal Tidy it with @outsider and @mason')).id
  const hidden = roomForGoal(db.sqlite, goalRow(db.sqlite, goal), AT).room.room_id
  members(hidden, ['coder', 'mason', 'outsider'])
  const of = (roomId: string) =>
    db.sqlite.prepare('SELECT workspace_id AS w FROM rooms WHERE id = ?').get(roomId)?.['w']
  expect(of(hidden)).toBe(id)

  expect(has('mason')).toEqual([true, true])
  expect(has('outsider')).toEqual([false, false])
  expect(allow('outsider')).toThrow('This agent doesn’t work in that folder.')
  // The page of the workspaces names the rooms the person knows.
  expect(listSharedWorkspaces(db.sqlite)[0]!.roomIds).toEqual([room])

  members(room, ['lead', 'coder'])
  expect(has('mason')).toEqual([false, false])
  expect(has('coder')).toEqual([true, true])
  setWorkspace(null)
  expect(has('coder')).toEqual([false, false])
  expect(allow('coder')).toThrow('This agent doesn’t work in that folder.')
})

test('RF-3: an archived room gives nobody its folder; a tick always does', () => {
  expect(has('mason')).toEqual([true, true])
  db.sqlite.prepare('UPDATE rooms SET archived = 1 WHERE id = ?').run(room)
  expect(has('mason')).toEqual([false, false])
  expect(listSharedWorkspaces(db.sqlite)[0]!.roomIds).toEqual([])
  db.sqlite.prepare('INSERT INTO workspace_agents (workspace_id, agent_id) VALUES (?, ?)').run(id, 'mason') // prettier-ignore
  expect(has('mason')).toEqual([true, true])
})
