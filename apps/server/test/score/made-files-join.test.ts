import { ChatResultsSchema, WorkspaceNamesSchema } from '@score/contract'
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { say, settled, start, type Chat, type Joined } from './join-helpers.ts'
import { addWorker, said } from './tools-join-helpers.ts'

// RT.U1-22 on the whole server in fake mode: a file that an agent makes with a command is a file of its chat.

const filesOf = async (joined: Joined, { roomId }: Chat) =>
  ChatResultsSchema.parse(await joined.api('GET', `/api/rooms/${roomId}/results`)).jobs.map(
    ({ files, outside, cut }) => ({
      files: files.map(({ name, target, fromCommand, removed, agentId }) => ({
        ...{ name, path: target.kind === 'workspace' ? target.path : null },
        ...{ fromCommand, removed, agentId },
      })),
      ...{ outside, cut },
    }),
  )
const folderOf = (id: string) => join(realpathSync(tmpdir()), 'score-workspaces', id)

test('NEW U1-22a: a page saved by a command is listed in its chat, and in no other', async () => {
  const joined = await start()
  const { id, chat } = await addWorker(joined)
  const other = await addWorker(joined)
  const run = await say(joined, chat, 'Save a page [fake:save coffee.html notes.md]')
  await settled(joined, run)
  expect(said(joined, run)).toContain('I saved the page as `/workspace/coffee.html`')
  const own = { fromCommand: true, removed: false, agentId: id }
  expect(await filesOf(joined, chat)).toEqual([
    {
      files: [
        { name: 'coffee.html', path: 'coffee.html', ...own },
        { name: 'notes.md', path: 'notes.md', ...own },
      ],
      ...{ outside: 0, cut: false },
    },
  ])
  expect(await filesOf(joined, other.chat)).toEqual([])
})

test('NEW U1-22d: a file that a tool wrote by its /workspace path is in the agent’s own folder', async () => {
  const joined = await start()
  const { id, chat } = await addWorker(joined)
  const run = await say(joined, chat, 'Save a page [fake:save coffee.html]')
  await settled(joined, run)
  joined.server.db.sqlite
    .prepare(
      `INSERT INTO messages (id, room_id, job_id, author_kind, author_agent_id, "to", parts, refs, streaming, created_at, updated_at)
       SELECT 'given', room_id, job_id, 'agent', ?, '[]', ?, '[]', 0, created_at, updated_at FROM messages
       WHERE room_id = ? AND job_id IS NOT NULL LIMIT 1`,
    )
    .run(
      id,
      JSON.stringify([{ kind: 'workspace', agentId: id, path: '/workspace/site/plan.md' }]),
      chat.roomId,
    )
  const [job] = await filesOf(joined, chat)
  expect(job).toMatchObject({ outside: 0 })
  expect(job!.files.map(({ path }) => path)).toContain('site/plan.md')
})

test('U22-g: what helper copies save is listed in the chat they work for', async () => {
  const joined = await start()
  const { id, chat } = await addWorker(joined)
  const run = await say(joined, chat, 'Share it out [fake:delegate-save 3]')
  await settled(joined, run)
  const [job] = await filesOf(joined, chat)
  expect(job!.files.map(({ path }) => path).sort()).toEqual([1, 2, 3].map((n) => `part-${n}.html`))
  expect(job!.files.every(({ agentId }) => agentId === id)).toBe(true)
})

test('U22-h: a name is a file only when it is one in this agent’s folder, however it is written', async () => {
  const joined = await start()
  const { id } = await addWorker(joined)
  const other = await addWorker(joined)
  const folder = folderOf(id)
  mkdirSync(join(folder, 'site'))
  writeFileSync(join(folder, 'site', 'index.html'), 'x')
  writeFileSync(join(folder, 'key.pem'), 'made up')
  writeFileSync(join(folderOf(other.id), 'theirs.md'), 'x')
  symlinkSync(folderOf(other.id), join(folder, 'way-out'))
  const names = [
    ...['site/index.html', './site/index.html', '/workspace/site/index.html'],
    ...[join(folder, 'site/index.html'), 'site', 'missing.html', 'key.pem', '/workspace/key.pem'],
    ...['../theirs.md', join(folderOf(other.id), 'theirs.md'), 'way-out/theirs.md', '/etc/hosts'],
    ...['/workspace/../theirs.md', '/workspace', '/', '~/x.md'],
  ]
  const url = (agent: string) => `/api/agents/${agent}/workspace/names`
  const { files } = WorkspaceNamesSchema.parse(await joined.api('POST', url(id), { names }))
  expect(files).toEqual(names.slice(0, 4).map((name) => ({ name, path: 'site/index.html' })))
  const refused = await joined.server.app.inject({
    ...{ method: 'POST', url: url(id), headers: { 'x-score-client': 'web' }, payload: { names } },
  })
  expect(refused.statusCode).toBe(401)
  expect((await joined.request('POST', url(id), { names: [] })).statusCode).toBe(400)
})
