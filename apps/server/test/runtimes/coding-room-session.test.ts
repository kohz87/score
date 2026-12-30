import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  addAgent,
  calls,
  db,
  dir,
  finished,
  makeRoom,
  request,
  roomId,
  runs,
  say,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'

// A session begun in one folder can't be gone on with in another: what the program is told when it begins again (RF-6).

setupCodingRuntime()

async function setProject() {
  const project = join(dir, 'project')
  mkdirSync(project)
  const { id } = (
    await request('POST', '/api/workspaces', { name: 'Project', path: project })
  ).json()
  await request('PUT', `/api/rooms/${roomId}/workspace`, { workspaceId: id })
  return project
}
const isResumed = ({ args }: { args: string[] }) => args.includes('--resume')
const count = (text: string, word: string) => text.split(word).length - 1

test('RF-6: after the folder changed the program begins anew, and is told the chat again', async () => {
  await addAgent()
  await makeRoom()
  // As every room of the new pages: a program that remembers is told only what is new.
  db.sqlite.prepare("UPDATE rooms SET routing = 'exchanges' WHERE id = ?").run(roomId)
  await say('@coder [fixture:stale] remember ZEBRA')
  await finished(1)
  const project = await setProject()
  await say('@coder [fixture:stale] which word was it?')
  await finished(2)
  expect(runs()[1]).toMatchObject({ status: 'completed' })
  const [, refused, fresh] = calls()
  expect([isResumed(refused!), isResumed(fresh!)]).toEqual([true, false])
  expect(fresh!.cwd).toBe(project)
  // The session it was refused would have known it.
  expect(refused!.prompt).not.toContain('ZEBRA')
  expect(fresh!.prompt).toContain('ZEBRA')
  expect(fresh!.prompt).toContain('Fresh start answer.')
  // Its orders come once, at the end, as in every turn.
  expect(count(fresh!.prompt, 'which word was it?')).toBe(1)
  expect(fresh!.prompt.trimEnd().endsWith('which word was it?')).toBe(true)
})

test('RF-6: a session that is gone when the turn begins is the same; one that goes on is told only what is new', async () => {
  await addAgent()
  await makeRoom()
  // As every room of the new pages: a program that remembers is told only what is new.
  db.sqlite.prepare("UPDATE rooms SET routing = 'exchanges' WHERE id = ?").run(roomId)
  await say('@coder [fixture:basic] remember ZEBRA')
  await finished(1)
  await say('@coder [fixture:basic] go on')
  await finished(2)
  expect(isResumed(calls()[1]!)).toBe(true)
  expect(calls()[1]!.prompt).not.toContain('ZEBRA')
  db.sqlite.exec('DELETE FROM coding_sessions')
  await say('@coder [fixture:basic] which word was it?')
  await finished(3)
  expect(isResumed(calls()[2]!)).toBe(false)
  expect(calls()[2]!.prompt).toContain('ZEBRA')
})
