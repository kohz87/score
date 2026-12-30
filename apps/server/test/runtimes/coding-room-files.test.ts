import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { expect, test } from 'vitest'
import { messageFromRow } from '../../src/domain/rooms.ts'
import { folderKey } from '../../src/workspace/agent-workspace.ts'
import {
  addAgent,
  app,
  calls,
  db,
  dir,
  finished,
  makeRoom,
  request,
  roomId,
  setupCodingRuntime,
  workspace,
} from './coding-runtime-helpers.ts'

// The files of a turn that works in the folder of its room, not in the agent's own (decision 265).

setupCodingRuntime()

const PDF = Buffer.from('%PDF-1.4\nmade up\n%%EOF')

/** A room that works in a project; Coder isn't ticked for it. */
async function roomWithProject(members?: string[]): Promise<string> {
  await addAgent()
  await makeRoom()
  const project = join(dir, 'project')
  mkdirSync(project)
  const { id } = (await request('POST', '/api/workspaces', { name: 'Project', path: project })).json()
  await request('PUT', `/api/rooms/${roomId}/workspace`, { workspaceId: id })
  if (members) db.sqlite.prepare('UPDATE rooms SET members = ? WHERE id = ?').run(JSON.stringify(members), roomId) // prettier-ignore
  return project
}
const attach = async () => {
  const { mediaId } = app.media!.store(PDF, 'application/pdf', 'plan.pdf')
  const sent = await request('POST', `/api/rooms/${roomId}/messages`, {
    ...{ text: '@coder read the plan', attachments: [{ mediaId, name: 'plan.pdf' }] },
  })
  expect(sent.statusCode, sent.body).toBe(200)
  return sent.json().message.id as string
}
/** What the agent was told, opened from where it ran. */
function opensThere(project: string) {
  const { cwd, prompt } = calls().at(-1)!
  expect(cwd).toBe(project)
  const told = /^Attached: (.+)$/m.exec(prompt)![1]!
  expect(isAbsolute(told)).toBe(true)
  expect(readFileSync(told)).toEqual(PDF)
  expect(told.startsWith(`${project}/attachments/`)).toBe(true)
  expect(existsSync(join(workspace, 'attachments'))).toBe(false)
}
const savedOf = (messageId: string) => {
  const { parts } = messageFromRow(db.sqlite.prepare('SELECT * FROM messages WHERE id = ?').get(messageId)) // prettier-ignore
  return parts.flatMap((part) => (part.kind === 'document' ? (part.saved ?? []) : []))
}

test('RF-4: an attached document lies where the agent works, and the path it is told opens there', async () => {
  const project = await roomWithProject()
  const id = await attach()
  await finished(1)
  opensThere(project)
  expect(savedOf(id)).toEqual([
    { agentId: 'coder', path: expect.stringMatching(/^attachments\/.+\/plan\.pdf$/), folder: folderKey(project) },
  ])
})

test('RF-4: also for an agent that is added to the room with the message', async () => {
  const project = await roomWithProject(['lead'])
  const id = await attach()
  const added = await request('POST', `/api/rooms/${roomId}/messages/${id}/add`, { agentId: 'coder' })
  expect(added.statusCode, added.body).toBe(200)
  await finished(1)
  opensThere(project)
  expect(savedOf(id)).toMatchObject([{ agentId: 'coder', folder: folderKey(project) }])
})

test('RF-4: a file of its own folder is named in full when it works elsewhere; at home everything is as it was', async () => {
  const project = await roomWithProject()
  writeFileSync(join(workspace, 'notes.md'), 'mine')
  const ask = () =>
    request('POST', `/api/rooms/${roomId}/messages`, {
      ...{ text: '@coder read it', attachments: [{ workspace: { agentId: 'coder', path: 'notes.md' } }] },
    })
  await ask()
  await finished(1)
  expect(calls().at(-1)).toMatchObject({ cwd: project })
  expect(calls().at(-1)!.prompt).toContain(`Workspace file: ${join(workspace, 'notes.md')}`)
  await request('PUT', `/api/rooms/${roomId}/workspace`, { workspaceId: null })
  await ask()
  await finished(2)
  expect(calls().at(-1)!.prompt).toMatch(/^Workspace file: notes\.md$/m)
  const id = await attach()
  await finished(3)
  expect(calls().at(-1)!.prompt).toMatch(/^Attached: attachments\/[\d-]+\/plan\.pdf$/m)
  expect(savedOf(id)[0]).not.toHaveProperty('folder')
})
