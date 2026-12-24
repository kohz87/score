import type { RepeatingJob, TaskSummary } from '@score/contract'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { SCENES } from '../../src/fake/story-replies.ts'
import { newChat, newHome, rowsOf, start, stop, until, type Joined } from './join-helpers.ts'
import { addWorker, decide, waitingCard } from './tools-join-helpers.ts'

// Tasks and repeating jobs on a whole server in fake mode, over its routes (RT.R5-7).

beforeEach(() => vi.stubEnv('SCORE_E2E_SEED_WORK', '1'))
afterEach(() => vi.unstubAllEnvs())

const taskList = async ({ api }: Joined) =>
  Object.values(
    (await api<{ columns: Record<string, TaskSummary[]> }>('GET', '/api/tasks')).columns,
  )
    .flat()
    .filter(({ by, title }) => by === 'score' && !SCENES.some((scene) => scene.title === title))
const stateOf = (joined: Joined, id: string) =>
  rowsOf(joined, 'SELECT status, note, run_id FROM score_tasks WHERE id = ?', id)[0]!
const begin = ({ api }: Joined, id: string) =>
  api('POST', `/api/tasks/${id}/actions`, { action: 'start' })
const ends = (joined: Joined, id: string, status: string) =>
  until(() => (stateOf(joined, id)['status'] === status ? stateOf(joined, id) : null))

test('the made-up work: a missed job is shown and not run, the next task follows, an agent says it can’t', async () => {
  const joined = await start()
  const items = await taskList(joined)
  const named = (title: string) => items.find((task) => task.title === title)!
  expect(items).toHaveLength(4)
  expect(named('Check the release notes').badge?.label).toMatch(/T-1/)

  // Noted by the start itself, not half a minute later.
  await until(() => rowsOf(joined, 'SELECT 1 FROM score_fires')[0])
  const { items: jobs } = await joined.api<{ items: RepeatingJob[] }>('GET', '/api/routines')
  expect(jobs.filter((job) => job.by === 'score')).toMatchObject([
    { title: 'Weekly link check', agentId: 'tester', lastFire: null },
    { title: 'Morning summary', agentId: 'writer', lastFire: { outcome: 'missed', jobId: null } },
  ])
  expect(
    rowsOf(joined, "SELECT 1 FROM runs WHERE runtime = 'score' AND id NOT LIKE 'seed_%'"),
  ).toEqual([])

  const [draft, check] = [named('Draft the release notes').id, named('Check the release notes').id]
  await begin(joined, check)
  await begin(joined, draft)
  // One that a person made by itself waits for the person's look, and what comes after it too.
  expect(await ends(joined, draft, 'review')).toMatchObject({ note: 'The work is done.' })
  expect(stateOf(joined, check)).toMatchObject({ status: 'todo' })
  await joined.api('POST', `/api/tasks/${draft}/actions`, { action: 'complete' })
  await ends(joined, check, 'review')
  const plan = named('Plan the next release').id
  await begin(joined, plan)
  expect(await ends(joined, plan, 'blocked')).toMatchObject({ note: 'I need the plan.' })

  // Another start seeds nothing again.
  const { home } = joined
  await stop(joined)
  expect(await taskList(await start(home))).toHaveLength(4)
}, 30_000)

test('a task waits for its card, and Pause and Resume hold it back and let it go', async () => {
  const joined = await start()
  const { id: agentId } = await addWorker(joined)
  const make = (title: string, body: string) =>
    joined.api<TaskSummary>('POST', '/api/tasks', { title, body, assignee: agentId })
  const { id } = await make('Clean up', '[fake:dangerous]')
  await begin(joined, id)
  const runId = await until(() => stateOf(joined, id)['run_id'] as string | null)
  const card = await waitingCard(joined, runId)
  expect((await taskList(joined)).find((task) => task.id === id)).toMatchObject({
    column: 'needs_you',
  })
  expect((await decide(joined, card, 'once')).statusCode).toBe(202)
  await ends(joined, id, 'review')

  await joined.api('POST', `/api/agents/${agentId}/pause`, {})
  const { id: later } = await make('Later', 'Say hello')
  await joined.request('POST', `/api/tasks/${later}/actions`, { action: 'start' })
  await joined.server.ingest.drain()
  expect(stateOf(joined, later)['run_id']).toBeNull()
  await joined.api('POST', `/api/agents/${agentId}/resume`, {})
  if (stateOf(joined, later)['status'] === 'todo') await begin(joined, later)
  await ends(joined, later, 'review')
}, 30_000)

test('a removed agent’s jobs are off, with the reason', async () => {
  const joined = await start(newHome())
  await newChat(joined, 'tester')
  await joined.api('DELETE', '/api/score-agents/tester')
  expect(
    rowsOf(joined, "SELECT enabled, paused_reason FROM score_repeating WHERE agent_id = 'tester'"),
  ).toEqual([{ enabled: 0, paused_reason: 'This agent was removed.' }])
})
