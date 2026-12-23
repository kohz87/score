import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { noteCopy, tidyCopies } from '../../src/code/remote/old-copies.ts'
import { storeProfile } from '../engines/engines-helpers.ts'
import { allow, press, serve, world } from './remote/helpers.ts'
import { AGENT, NOW, PROJECT, TWIN } from './helpers.ts'

// RT.U4-9: Score's own copy for push and pull goes with the project and the agent it was made for, and never before.

function copies() {
  const at = world()
  const { db, folders } = at.at
  const file = path.join(at.home, 'code', `${at.folder.key}.git`)
  const rows = (table: string) =>
    db.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE folder = ?`).get(at.folder.key)![
      'n'
    ]
  return {
    ...{ at, db, file, rows },
    tidy: () => tidyCopies({ db, home: at.home, folders }),
    noProject: (id: string) => db.sqlite.prepare('DELETE FROM workspaces WHERE id = ?').run(id),
    noAgent() {
      at.at.team.delete('builder')
      storeProfile(db, 'builder', 'score')
      db.sqlite.prepare("UPDATE agent_profiles SET removed_at = ? WHERE id = 'builder'").run(NOW)
    },
  }
}

test('a copy goes when the agent and the project of its folder are both removed, and its address with it', async () => {
  const h = copies()
  const server = serve(h.at)
  await allow(server, await press(server, 'push', h.at))
  expect([fs.existsSync(h.file), h.rows('code_remotes'), h.rows('code_copies')]).toEqual([true, 1, 1]) // prettier-ignore
  expect(await h.tidy()).toBe(0)
  // `twin` is a project with the same folder, so somebody can still push from it.
  h.noAgent()
  expect(await h.tidy()).toBe(0)
  expect(fs.existsSync(h.file)).toBe(true)
  h.noProject('twin')
  expect(await h.tidy()).toBe(1)
  expect([fs.existsSync(h.file), h.rows('code_remotes'), h.rows('code_copies')]).toEqual([false, 0, 0]) // prettier-ignore
  // The folder itself is never touched.
  expect(fs.existsSync(path.join(h.at.at.own, '.git'))).toBe(true)
})

test('an agent nobody can reach right now isn’t a removed one, and other folders’ copies stay', async () => {
  const h = copies()
  fs.mkdirSync(h.file, { recursive: true })
  noteCopy(h.db, h.at.folder.key, AGENT)
  noteCopy(h.db, h.at.folder.key, TWIN)
  const site = 'c'.repeat(64)
  noteCopy(h.db, site, PROJECT)
  const other = path.join(h.at.home, 'code', `${site}.git`)
  fs.mkdirSync(other)
  h.noProject('twin')
  h.at.at.off.hermes = true
  h.at.at.team.delete('builder')
  expect(await h.tidy()).toBe(0)
  expect([fs.existsSync(h.file), fs.existsSync(other)]).toEqual([true, true])
  h.noProject('site')
  expect(await h.tidy()).toBe(1)
  expect([fs.existsSync(h.file), fs.existsSync(other)]).toEqual([true, false])
})
