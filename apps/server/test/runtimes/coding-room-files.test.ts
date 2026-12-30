import type { ChatResultsJob } from '@score/contract'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { expect, test } from 'vitest'
import { messageFromRow } from '../../src/domain/rooms.ts'
import { isCodingId } from '../../src/engines/engine-of.ts'
import { folderKey } from '../../src/workspace/agent-workspace.ts'
import { insertRow } from '../db-helpers.ts'
import {
  addAgent,
  app,
  calls,
  db,
  dir,
  finished,
  makeRoom,
  replies,
  request,
  roomId,
  say,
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
  const { id } = (
    await request('POST', '/api/workspaces', { name: 'Project', path: project })
  ).json()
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
const toldPath = () => /^Attached: (.+)$/m.exec(calls().at(-1)!.prompt)![1]!
/** What the agent was told, opened from where it ran. */
function opensThere(project: string) {
  const { cwd } = calls().at(-1)!
  expect(cwd).toBe(project)
  const told = toldPath()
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
    {
      agentId: 'coder',
      path: expect.stringMatching(/^attachments\/.+\/plan\.pdf$/),
      folder: folderKey(project),
    },
  ])
})

test('RF-4: also for an agent that is added to the room with the message', async () => {
  const project = await roomWithProject(['lead'])
  const id = await attach()
  const added = await request('POST', `/api/rooms/${roomId}/messages/${id}/add`, {
    agentId: 'coder',
  })
  expect(added.statusCode, added.body).toBe(200)
  await finished(1)
  opensThere(project)
  expect(savedOf(id)).toMatchObject([{ agentId: 'coder', folder: folderKey(project) }])
})

test('RF-4: a file of its own folder is named in full when it works elsewhere; at home too', async () => {
  const project = await roomWithProject()
  writeFileSync(join(workspace, 'notes.md'), 'mine')
  const ask = () =>
    request('POST', `/api/rooms/${roomId}/messages`, {
      ...{
        text: '@coder read it',
        attachments: [{ workspace: { agentId: 'coder', path: 'notes.md' } }],
      },
    })
  await ask()
  await finished(1)
  expect(calls().at(-1)).toMatchObject({ cwd: project })
  expect(calls().at(-1)!.prompt).toContain(`Workspace file: ${join(workspace, 'notes.md')}`)
  await request('PUT', `/api/rooms/${roomId}/workspace`, { workspaceId: null })
  await ask()
  await finished(2)
  expect(calls().at(-1)!.prompt).toContain(`Workspace file: ${join(workspace, 'notes.md')}`)
  const id = await attach()
  await finished(3)
  expect(readFileSync(toldPath())).toEqual(PDF)
  expect(toldPath().startsWith(`${workspace}/attachments/`)).toBe(true)
  expect(savedOf(id)[0]).not.toHaveProperty('folder')
})

test('RF-5: Results names the file where the run worked, and never shows the one of that name in its own folder', async () => {
  const project = await roomWithProject()
  writeFileSync(join(workspace, 'hello.txt'), 'the other one')
  await say('@coder please add a greeting')
  await finished(1)
  // The made-up program always names /work; a real one names the folder it runs in.
  for (const [table, column] of [
    ['watch_frames', 'payload'],
    ['tool_calls', 'preview'],
    ['messages', 'parts'],
  ])
    // prettier-ignore
    db.sqlite.prepare(`UPDATE ${table} SET ${column} = replace(${column}, '/work/', ?)`).run(`${project}/`)
  const folder = folderKey(project)
  const results = async () =>
    (await request('GET', `/api/rooms/${roomId}/results`)).json().jobs[0] as ChatResultsJob
  const target = { kind: 'workspace', path: 'hello.txt', folder }
  expect(await results()).toMatchObject({ outside: 0, files: [{ agentId: 'coder', target }] })

  const reply = replies().at(-1)!
  const file = (query: string) => request('GET', `/api/agents/coder/workspace/file?path=${query}`)
  writeFileSync(join(project, 'hello.txt'), 'from the project')
  for (const at of [folder, `of:${reply.id}`])
    expect((await file(`hello.txt&folder=${at}`)).body).toBe('from the project')
  expect((await file('hello.txt')).body).toBe('the other one')
  const full = join(project, 'hello.txt')
  const messageId = reply.id
  const names = await request('POST', '/api/agents/coder/workspace/names', {
    names: ['hello.txt', { name: 'hello.txt', messageId }, { name: full, messageId }],
  })
  expect(names.json().files).toEqual([
    { name: 'hello.txt', path: 'hello.txt' },
    { name: 'hello.txt', path: 'hello.txt', messageId, folder },
    { name: full, path: 'hello.txt', messageId, folder },
  ])

  // It is gone there: that is said, whatever lies in the agent's own folder.
  rmSync(full)
  expect((await file(`hello.txt&folder=${folder}`)).statusCode).toBe(404)
  // The room works elsewhere now: the run stays where it was.
  await request('PUT', `/api/rooms/${roomId}/workspace`, { workspaceId: null })
  expect((await results()).files[0]!.target).toEqual(target)
  db.sqlite.exec('DELETE FROM workspaces')
  rmSync(project, { recursive: true })
  expect((await file(`hello.txt&folder=${folder}`)).statusCode).toBe(409)
})

test('RF-5: the folder is only a name that Score knows, and every rule of the route holds in it', async () => {
  const project = await roomWithProject()
  await say('@coder please add a greeting')
  await finished(1)
  const folder = folderKey(project)
  const get = (path: string, at = folder, agent = 'coder') =>
    request(
      'GET',
      `/api/agents/${agent}/workspace/file?path=${encodeURIComponent(path)}&folder=${encodeURIComponent(at)}`,
    )
  const outside = join(dir, 'outside.txt')
  for (const path of [outside, join(project, 'id_rsa'), join(project, 'a.txt')])
    writeFileSync(path, 'x')
  symlinkSync(outside, join(project, 'link.txt'))
  symlinkSync(dir, join(project, 'up'))
  expect((await get('a.txt')).statusCode).toBe(200)
  for (const path of ['id_rsa', '../outside.txt', 'link.txt', 'up/outside.txt', outside])
    expect((await get(path)).statusCode, path).toBeGreaterThanOrEqual(400)
  // No path, no folder that nobody named, and none by another agent's message.
  for (const [at, status] of [
    [project, 400],
    [folderKey(dir), 409],
    ['of:', 400],
  ] as const)
    // prettier-ignore
    expect((await get('a.txt', at)).statusCode, at).toBe(status)
  mkdirSync(join(dir, 'second'))
  await addAgent({ id: 'second', name: 'Second', workspace: join(dir, 'second') })
  expect((await get('a.txt', `of:${replies().at(-1)!.id}`, 'second')).statusCode).toBe(409)
  // It is read there, not changed.
  const url = `/api/agents/coder/workspace/file?path=a.txt&folder=${folder}`
  expect((await request('PUT', url, { content: 'y', etag: null })).statusCode).toBe(409)
  expect(readFileSync(join(project, 'a.txt'), 'utf8')).toBe('x')
})

/** `hello.txt` as the link of a message opens it, with the status when there is none. */
const opened = async (name: string) => {
  const answer = await request(
    'GET',
    `/api/agents/coder/workspace/file?path=hello.txt&folder=${name}`,
  )
  return answer.statusCode === 200 ? answer.body : answer.statusCode
}
/** Coder ran in the project, and both folders have a `hello.txt`. */
async function ranThere(): Promise<{ project: string; of: string }> {
  const project = await roomWithProject()
  await say('@coder please add a greeting')
  await finished(1)
  writeFileSync(join(workspace, 'hello.txt'), 'the other one')
  writeFileSync(join(project, 'hello.txt'), 'from the project')
  return { project, of: `of:${replies().at(-1)!.id}` }
}

test('RF-10: the link of an old message leads where its run worked, whatever runs the agent now', async () => {
  const { project, of } = await ranThere()
  insertRow(db.sqlite, 'agent_profiles', {
    ...{ id: 'coder', name: 'Coder', engine: 'hermes', workspace },
    ...{ created_at: '2026-12-30T00:00:00.000Z', updated_at: '2026-12-30T00:00:00.000Z' },
  })
  expect(isCodingId(db.sqlite, 'coder')).toBe(false)
  for (const name of [of, folderKey(project)]) expect(await opened(name)).toBe('from the project')
})

test('RF-10: a message that nobody wrote, or somebody else, names no folder; one that ran at home does', async () => {
  const { of } = await ranThere()
  const person = db.sqlite.prepare("SELECT id FROM messages WHERE author_kind = 'you'").get()!
  for (const name of ['of:nobody', `of:${String(person['id'])}`])
    expect(await opened(name)).toBe(409)
  const { files } = (
    await request('POST', '/api/agents/coder/workspace/names', {
      names: [{ name: 'hello.txt', messageId: 'nobody' }],
    })
  ).json()
  expect(files).toEqual([])
  // A text of its own that no run wrote doesn't say where it worked.
  insertRow(db.sqlite, 'messages', {
    ...{ id: 'posted', room_id: roomId, author_kind: 'agent', author_agent_id: 'coder' },
    ...{ to: '[]', parts: '[{"kind":"text","text":"hello.txt"}]', refs: '[]', streaming: 0 },
    ...{ created_at: '2026-12-30T00:00:00.000Z', updated_at: '2026-12-30T00:00:00.000Z' },
  })
  expect(await opened('of:posted')).toBe(409)
  await request('PUT', `/api/rooms/${roomId}/workspace`, { workspaceId: null })
  await say('@coder once more')
  await finished(2)
  const home = replies().find(({ id }) => id !== 'posted' && `of:${id}` !== of)!
  writeFileSync(join(workspace, 'hello.txt'), 'the other one')
  expect(await opened(`of:${home.id}`)).toBe('the other one')
  expect(await opened(of)).toBe('from the project')
})

test('RF-11: a message that waits while its room gets a workspace still tells a path that opens', async () => {
  const project = await roomWithProject()
  const { id } = (await request('GET', '/api/workspaces')).json().workspaces[0]
  await request('PUT', `/api/rooms/${roomId}/workspace`, { workspaceId: null })
  await say('@coder first')
  await attach()
  await request('PUT', `/api/rooms/${roomId}/workspace`, { workspaceId: id })
  await finished(2)
  expect(calls().at(-1)!.cwd).toBe(project)
  expect(isAbsolute(toldPath())).toBe(true)
  expect(readFileSync(toldPath())).toEqual(PDF)
})

test('RF-12: a link that stands where the project was is not followed', async () => {
  const { project, of } = await ranThere()
  const elsewhere = join(dir, 'elsewhere')
  mkdirSync(elsewhere)
  writeFileSync(join(elsewhere, 'hello.txt'), 'a third one')
  renameSync(project, join(dir, 'moved'))
  symlinkSync(elsewhere, project)
  for (const name of [of, folderKey(project)]) expect(await opened(name)).toBe(409)
})
