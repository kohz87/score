import type { Approval, HomeResponse, TaskDetail, TaskSummary } from '@score/contract'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { FAKE_CLI } from '../runtimes/coding-fixtures.ts'
import { addAgent, newHome, rowsOf, start, until, type Joined } from './join-helpers.ts'

// RT.U5-6 (1, 3), the whole server with the stand-in programs: a task on Claude Code and on Codex, from its start to its end, what
// they ask meanwhile, and the result back at the agent that gave it.

let joined: Joined
beforeEach(async () => {
  vi.setConfig({ testTimeout: 60_000 })
  vi.stubEnv('SCORE_CODING_FAKE_CLI', FAKE_CLI)
  const home = newHome()
  joined = await start(home)
  const workspace = join(home, '..', 'ws')
  mkdirSync(workspace, { recursive: true })
  for (const [id, runtime] of [
    ['coder', 'claude-code'],
    ['other', 'codex'],
  ] as const)
    await joined.api('POST', '/api/coding-agents', {
      ...{
        id,
        name: id,
        runtime,
        workspace,
        permission: 'workspace-write',
        acknowledgeReads: true,
      },
      style: { color: '#19C39A', shape: 'hexagon' },
    })
})
afterEach(() => void vi.unstubAllEnvs())

const make = async (assignee: string, body: string, more: object = {}): Promise<string> => {
  const { id } = await joined.api<TaskSummary>('POST', '/api/tasks', { title: 'Look', body, assignee, ...more }) // prettier-ignore
  await act(id, 'start')
  return id
}
const act = (id: string, action: string, text?: string) =>
  joined.api('POST', `/api/tasks/${id}/actions`, { action, ...(text ? { text } : {}) })
const task = (id: string) => joined.api<TaskDetail>('GET', `/api/tasks/${id}`)
/** As `until`, for what is asked over HTTP. */
async function soon<T>(read: () => Promise<T | null>): Promise<T> {
  for (let i = 0; i < 400; i += 1) {
    const found = await read()
    if (found !== null) return found
    await wait(50)
  }
  throw new Error('It did not happen in 20 s')
}
const rests = (id: string, column: string) =>
  soon(async () => {
    const now = await task(id)
    return now.column === column ? now : null
  })

test.each(['coder', 'other'])('%s works on a task; how it ends moves the card', async (agent) => {
  const done = await rests(await make(agent, '[fixture:task] [task:DONE]'), 'done')
  expect(done).toMatchObject({ outcome: 'done', resultNew: true, need: null })
  expect(done.note).toMatch(/\.txt/)
  expect(done.note).not.toContain('TASK')
  // Without the line nobody calls it done, and a person looks.
  const unclear = await rests(await make(agent, '[fixture:task]'), 'needs_you')
  expect(unclear).toMatchObject({ need: { kind: 'unclear' }, outcome: null })
  const cant = await rests(
    await make(agent, '[fixture:task] [task:COULD NOT: no such file]'),
    'needs_you',
  )
  expect(cant).toMatchObject({ need: { kind: 'couldnt' }, outcome: 'couldnt' })
  expect(cant.note).toMatch(/^no such file/)
  // A question, and the answer goes into the same context.
  const id = await make(agent, '[fixture:task] [task:QUESTION: Which color? | Blue | Green]')
  expect(await rests(id, 'needs_you')).toMatchObject({
    need: { kind: 'question', choices: ['Blue', 'Green'] },
    note: 'Which color?',
  })
  const [before] = rowsOf(joined, 'SELECT job_id FROM score_tasks WHERE id = ?', id)
  await act(id, 'answer', 'Blue [task:DONE]')
  await rests(id, 'done')
  expect(rowsOf(joined, 'SELECT job_id, tries FROM score_tasks WHERE id = ?', id)).toEqual([
    { ...before, tries: 2 },
  ])
})

test('its own question becomes a card that names the task, for a task a person began', async () => {
  const id = await make('coder', '[fixture:asktask] [task:DONE]')
  const [card] = await soon(async () => {
    const { items } = await joined.api<{ items: Approval[] }>(
      'GET',
      '/api/approvals?status=pending',
    )
    const own = items.filter(({ agentId }) => agentId === 'coder')
    return own.length ? own : null
  })
  expect(card).toMatchObject({ agentId: 'coder', command: 'npm run build -- --mode staging' })
  expect(card!.refs).toContainEqual({ kind: 'task', taskId: id })
  expect((await task(id)).column).toBe('needs_you')
  await joined.api('POST', `/api/approvals/${card!.id}/decision`, { choice: 'once' })
  await rests(id, 'done')
})

test('Stop puts it back into To do, and nobody is asked anything', async () => {
  const id = await make('coder', '[fixture:slow]')
  await until(() => rowsOf(joined, "SELECT 1 FROM runs WHERE runtime = 'claude-code' AND status = 'running'")[0]) // prettier-ignore
  await act(id, 'stop')
  expect(await rests(id, 'planned')).toMatchObject({ badge: { kind: 'stopped' }, need: null })
})

test('the main agent gives it a task from Home, and hears what came of it', async () => {
  await addAgent(joined, 'helper')
  const { main } = await joined.api<HomeResponse>('PUT', '/api/home/main', { agentId: 'helper' })
  await joined.api('POST', `/api/rooms/${main!.roomId}/messages`, {
    ...{ text: '[fake:give coder Slow search]', home: true },
  })
  const [told] = await until(() => {
    const rows = rowsOf(joined, "SELECT input, state FROM message_runs WHERE input LIKE 'This is what came of%'") // prettier-ignore
    return rows[0]?.['state'] === 'completed' ? rows : null
  })
  // The stand-in ends without the line: the giver hears just that, and never that it is done.
  expect(String(told!['input'])).toContain('coder ended without saying whether it is done.')
  expect(String(told!['input'])).toContain('> Slow search\n> Created hello.txt')
})
