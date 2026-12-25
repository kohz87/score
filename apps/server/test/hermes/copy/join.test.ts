import type {
  AgentDetail,
  BackToHermes,
  EngineChanged,
  EngineChangePreview,
  HermesCopyPreview,
  HermesCopyRequest,
  HermesLeftResponse,
  KeyReader,
  RepeatingJob,
  TaskSummary,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test } from 'vitest'
import type { HermesSource } from '../../../src/domain/hermes-copy/types.ts'
import { createFakeCopySource } from '../../../src/hermes/fake/copy-source.ts'
import {
  addAgent,
  configFor,
  MODEL,
  newChat,
  newHome,
  PASSWORD,
  REPLY,
  rowsOf,
  say,
  settled,
  shown,
  start,
  type Joined,
} from '../../score/join-helpers.ts'

// The move over its routes, on a whole server in fake mode (RT.R7-7). Hermes is the made-up one; `off` is what the person
// has paused there.

function hermes() {
  const off = new Set<string>()
  const made = createFakeCopySource()
  const source: HermesSource = {
    ...made,
    jobs: async (id) =>
      (await made.jobs(id)).map((job) => (off.has(job.id) ? { ...job, enabled: false } : job)),
  }
  return { off, source }
}
/** With the one agent that fake mode can still have on the made-up Hermes. */
function begin(hermesCopy: HermesSource) {
  const home = newHome()
  return start(home, { hermesCopy, config: { ...configFor(home), fakeHermes: true } })
}
const COPY = '/api/agents/keeper/hermes-copy'
const ENGINE = '/api/agents/keeper/engine'
const LEFT = '/api/settings/hermes-left'
const JOB = 'a1b2c3d4e5f6'
const WAY_BACK = { engine: 'hermes', confirm: true, password: PASSWORD }
const setPassword = ({ api }: Joined) =>
  api('PUT', '/api/session/security/password', { password: PASSWORD })
const model = { providerId: 'helper-models', model: MODEL }

const send = (joined: Joined, body: object, key = randomUUID(), url = COPY) =>
  joined.request('POST', url, body, key)
const read = ({ api }: Joined) => api<HermesCopyPreview>('GET', `${COPY}?to=score`)
/** Everything that is offered, ticked. */
function requestOf({ digest, parts }: HermesCopyPreview): HermesCopyRequest {
  const ids = (name: string) =>
    parts
      .find(({ part }) => part === name)!
      .items.filter(({ result }) => result !== 'left')
      .map(({ id }) => id)
  return {
    ...{ digest, to: 'score', model, keep: [] },
    ...{ notes: ids('notes'), skills: ids('skills'), jobs: ids('jobs'), tasks: ids('tasks') },
  }
}
const engineOf = async ({ api }: Joined, id = 'keeper') =>
  (await api<{ items: AgentDetail[] }>('GET', '/api/agents')).items.find((one) => one.id === id)
    ?.engine
const jobsOf = async ({ api }: Joined) =>
  (await api<{ items: RepeatingJob[] }>('GET', '/api/routines')).items.filter(
    ({ agentId }) => agentId === 'keeper',
  )
/** The made-up team works by itself after a start; nothing can move before that is over. */
const free = async (joined: Joined) => {
  // As the web does: the team is stored when it is first listed.
  expect(await engineOf(joined)).toBe('hermes')
  // Its story isn't told twice, so a while without work is its end.
  for (let quiet = 0, asked = 0; quiet < 20; asked++) {
    if (asked > 800) throw new Error('The made-up team never got done')
    const { blockers } = await read(joined)
    quiet = blockers.some(({ kind }) => kind === 'run' || kind === 'hermes_task') ? 0 : quiet + 1
    await wait(10)
  }
}
const errorOf = (response: { json(): unknown }) =>
  (response.json() as { error: { code: string; details?: { blockers: { kind: string }[] } } }).error

test('there and back: blocked by a job, moved, a turn in the old chat with the recap, a job on, back, and again', async () => {
  const { off, source } = hermes()
  const joined = await begin(source)
  const { api } = joined
  await setPassword(joined)
  await addAgent(joined)
  const chat = await newChat(joined, 'keeper')
  await settled(joined, await say(joined, chat, 'Remember the blue door.'))
  await free(joined)

  const readers = async () =>
    (await api<{ items: KeyReader[] }>('GET', '/api/model-providers/key-readers')).items
      .map(({ agentId }) => agentId)
      .filter((id) => id === 'keeper')
  expect(await readers()).toEqual(['keeper'])

  // On in Hermes: refused, and nothing is there.
  const first = await read(joined)
  expect(first.blockers).toContainEqual({ kind: 'hermes_job', id: JOB, label: 'Morning overview' })
  const refused = await send(joined, requestOf(first))
  expect([refused.statusCode, errorOf(refused).code]).toEqual([409, 'engine_change_blocked'])
  expect(rowsOf(joined, 'SELECT 1 FROM hermes_copies')).toEqual([])

  // The person turns it off there. What was read before counts no more.
  off.add(JOB)
  const stale = await send(joined, requestOf(first))
  expect([stale.statusCode, errorOf(stale).code]).toEqual([409, 'copy_changed'])
  const preview = await read(joined)
  expect(preview.blockers).toEqual([])
  // "Show all" is the same reading.
  const whole = await api<HermesCopyPreview>('GET', `${COPY}?to=score&part=notes`)
  expect(whole.digest).toBe(preview.digest)

  const request = requestOf(preview)
  const key = randomUUID()
  const [moved, again] = [await send(joined, request, key), await send(joined, request, key)]
  expect(moved.statusCode, moved.body).toBe(200)
  // The same request twice is one move.
  expect(again.json()).toEqual(moved.json())
  expect(rowsOf(joined, 'SELECT 1 FROM hermes_copies')).toHaveLength(1)
  expect((moved.json() as EngineChanged).engine).toBe('score')
  expect(await engineOf(joined)).toBe('score')
  expect(await readers()).toEqual([])

  // The old chat goes on, and the new engine is told what was said.
  const run = await say(joined, chat, 'What did I tell you?')
  expect((await settled(joined, run))['runtime']).toBe('score')
  expect(shown(joined, run)).toBe(REPLY)
  const told = rowsOf(joined, "SELECT parts FROM score_entries WHERE run_id = ? AND role = 'user'", run) // prettier-ignore
  expect(JSON.stringify(told)).toContain('blue door')

  // Its jobs are Score's, each once, and off until the person turns one on.
  const jobs = await jobsOf(joined)
  expect(jobs.map(({ by }) => by)).toEqual(jobs.map(() => 'score'))
  expect(new Set(jobs.map(({ title }) => title)).size).toBe(jobs.length)
  expect(jobs.filter(({ enabled }) => enabled)).toEqual([])
  const copy = jobs.find(({ title }) => title === 'Morning overview')!
  await api('PATCH', `/api/routines/${copy.id}`, { enabled: true })
  expect((await api<HermesLeftResponse>('GET', LEFT)).onTwice).toEqual([])
  off.delete(JOB)
  const left = await api<HermesLeftResponse>('GET', LEFT)
  expect(left.onTwice).toEqual([{ agentId: 'keeper', jobId: copy.id, title: 'Morning overview' }])
  expect(left.lastMove).toMatchObject({ agentId: 'keeper' })
  expect(Date.parse(left.lastMove!.waitUntil) - Date.parse(left.lastMove!.at)).toBe(14 * 86_400_000)
  expect(left.onHermes.map(({ agentId }) => agentId)).not.toContain('keeper')
  off.add(JOB)

  // What going back means is said before, and is what is done.
  const way = await api<EngineChangePreview>('GET', `${ENGINE}?to=hermes`)
  expect(way).toMatchObject({ from: 'score', to: 'hermes', blockers: [] })
  expect(way.back).toMatchObject({ turns: 1, texts: [], jobsOff: ['Morning overview'] })
  // Asked for every time, as for a move to Codex: there it can run commands as the person's own account.
  const goBack = (over: object) =>
    joined.request('PUT', ENGINE, { engine: 'hermes', confirm: true, ...over })
  for (const over of [{}, { password: 'not it' }]) {
    const denied = await goBack(over)
    expect([denied.statusCode, errorOf(denied).code]).toEqual([403, 'wrong_password'])
    expect(await engineOf(joined)).toBe('score')
  }
  expect((await api<EngineChangePreview>('GET', `${ENGINE}?to=hermes`)).back).toEqual(way.back)
  const back = await api<EngineChanged>('PUT', ENGINE, WAY_BACK)
  expect(back.back).toEqual(way.back satisfies BackToHermes | undefined)
  expect(await engineOf(joined)).toBe('hermes')
  expect((await joined.request('GET', `${ENGINE}?to=hermes`)).statusCode).toBe(422)
  const hermesRun = await say(joined, chat, 'And now?')
  expect((await settled(joined, hermesRun))['runtime']).not.toBe('score')
  expect((await jobsOf(joined)).filter(({ by, enabled }) => by === 'score' && enabled)).toEqual([])

  // A second move finds what the first one made.
  await free(joined)
  const second = await send(joined, requestOf(await read(joined)))
  expect(second.statusCode, second.body).toBe(200)
  expect(await engineOf(joined)).toBe('score')
  const after = await jobsOf(joined)
  expect(after.map(({ id }) => id).sort()).toEqual(jobs.map(({ id }) => id).sort())
  expect(joined.log.filter((line) => /"level":(?:50|60)/.test(line))).toEqual([])
}, 60_000)

test('an original is never beside its copy: not in the list, and not for a board that is open', async () => {
  const { off, source } = hermes()
  off.add(JOB)
  const joined = await begin(source)
  const { api } = joined
  await setPassword(joined)
  await addAgent(joined)
  await free(joined)
  // The board of the made-up Hermes has the task that is copied.
  const { projectTask, summaryDetail } = await import('../../../src/domain/tasks.ts')
  const original: TaskSummary = {
    ...{ id: 't_build', key: 't_build', title: 'Check the plan', column: 'planned' },
    ...{ hermesStatus: 'blocked', assignee: 'keeper', reviewer: null, roomId: null, badge: null },
    ...{ progress: null, elapsedSec: null, note: null, updatedAt: '2026-12-21T09:00:00.000Z' },
  }
  const { db } = joined.server
  db.tx((sqlite) => void projectTask(sqlite, summaryDetail(original), 1, 'made-up'))
  const board = async () => {
    const { columns } = await api<{ columns: Record<string, TaskSummary[]> }>('GET', '/api/tasks')
    return Object.values(columns)
      .flat()
      .filter(({ title }) => title === 'Check the plan')
  }
  expect((await board()).map(({ id }) => id)).toEqual(['t_build'])

  const seq = () => Number(rowsOf(joined, 'SELECT max(seq) AS seq FROM events')[0]!['seq'])
  const told = (from: number) =>
    rowsOf(
      joined,
      "SELECT data FROM events WHERE type = 'task.upserted' AND seq > ? ORDER BY seq",
      String(from),
    )
      .map(({ data }) => JSON.parse(String(data)) as TaskSummary)
      .filter(({ title }) => title === 'Check the plan')
  const before = seq()
  const moved = await send(joined, requestOf(await read(joined)))
  expect(moved.statusCode, moved.body).toBe(200)
  const [copy, ...more] = await board()
  expect([copy!.by, more]).toEqual(['score', []])
  const heard = new Map(told(before).map((task) => [task.id, task.hermesStatus]))
  expect(heard).toEqual(new Map([[copy!.id, 'blocked'], ['t_build', 'archived']])) // prettier-ignore

  const { hermesTaskUpdate } = await import('../../../src/domain/tasks.ts')
  expect(hermesTaskUpdate(db.sqlite, summaryDetail(original))).toEqual([])

  const later = seq()
  await api('PUT', ENGINE, WAY_BACK)
  expect(told(later).map(({ id, hermesStatus }) => [id, hermesStatus])).toEqual([
    ['t_build', 'blocked'],
  ])
  expect((await board()).map(({ id }) => id)).toContain('t_build')
}, 60_000)
