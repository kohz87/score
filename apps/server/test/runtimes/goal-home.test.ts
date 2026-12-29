import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { GoalResponseSchema, GoalWorkResponseSchema, type GoalOldCopy } from '@score/contract'
import { beforeEach, expect, test, vi } from 'vitest'
import { HoldsBrought, type GoalHome, type GoalPlace } from '../../src/domain/goals/work/place.ts'
import { HttpError } from '../../src/errors.ts'
import { fakeGoalPlace } from '../../src/fake/goal-place.ts'
import { insertRow } from '../db-helpers.ts'
import { addAgent, app, db, dir, rebootWith, request, setupCodingRuntime } from './coding-runtime-helpers.ts' // prettier-ignore

// Decision 243 over HTTP: the way of a goal's work to the person, with a made-up copy. With real Git: code/copies/bring-home.test.ts.

setupCodingRuntime()
const seen = { into: 'main', head: 'a'.repeat(40), tip: 'b'.repeat(40) }
const ask = {
  ...{ id: 'ask-1', kind: 'push', folder: 'project:atlas', digest: 'a'.repeat(64), state: 'open' },
  ...{ at: '2026-10-24T07:59:00.000Z', expiresAt: '2026-10-24T08:09:00.000Z', result: null },
  card: {
    ...{ address: 'https://git.example/team/atlas.git', addressIsNew: false, branch: 'goal-tidy' },
    ...{
      commits: [{ id: 'b'.repeat(40), subject: 'Tidy' }],
      files: 1,
      keys: [],
      searchedAll: true,
      largeFiles: false,
    },
  },
} as const
const home = {
  look: vi.fn(() => Promise.resolve(seen)),
  merge: vi.fn<GoalHome['merge']>(() => Promise.resolve()),
  has: vi.fn<GoalHome['has']>(() => Promise.resolve(true)),
  hasRemote: vi.fn<GoalHome['hasRemote']>(() => Promise.resolve(false)),
  push: vi.fn<GoalHome['push']>(() => Promise.resolve(ask as never)),
}
const startClean = vi.fn<(root: string) => Promise<void>>(async (root) => {
  db.sqlite.prepare('UPDATE work_copies SET set_aside_at = ? WHERE root = ?').run(AT, root)
})
const LOST: GoalOldCopy = {
  ...{ lost: 'It has 2 files.', seen: 'one', kept: [{ name: 'uploads/', count: 2 }] },
  ...{ more: { places: 0, files: 0 }, goes: [], where: '~/kept', days: 30, stays: null },
}
const oldCopy = {
  lost: vi.fn<(root: string) => Promise<GoalOldCopy>>(() => Promise.resolve(LOST)),
  remove: vi.fn<(root: string, seen: string) => Promise<void>>(async (root) => {
    db.sqlite.prepare('DELETE FROM work_copies WHERE root = ?').run(root)
  }),
}
const saveName = vi.fn<NonNullable<GoalPlace['saveName']>>()
const SAVED = { tree: 't', commit: 'new', files: [], filesLeft: 0 }
const COPY = '00000000-0000-4000-8000-000000000001'
const AT = '2026-10-24T08:00:00.000Z'
let chat: string
beforeEach(async () => {
  for (const one of [...Object.values(home), ...Object.values(oldCopy), startClean, saveName])
    one.mockClear()
  await rebootWith({
    goalPlace: (db) => {
      const place = fakeGoalPlace(db)
      const root = join(dir, COPY)
      return {
        ...{ ...place, home, startClean, oldCopy, saveName },
        make: async (...of) => ({ ...(await place.make(...of)), root, branch: 'goal-tidy' }),
      }
    },
  })
  mkdirSync(join(dir, 'atlas'))
  mkdirSync(join(dir, COPY))
  await addAgent({ id: 'atlas', name: 'Atlas', runtime: 'codex', workspace: join(dir, 'atlas') })
  chat = (await request('GET', '/api/rooms')).json<{ directs: { id: string }[] }>().directs[0]!.id
})
const post = (url: string, body: object = {}) => request('POST', url, body)
const get = async (id: string) =>
  GoalResponseSchema.parse((await request('GET', `/api/goals/${id}`)).json()).goal
const copyOf = async (id: string) =>
  GoalWorkResponseSchema.parse((await request('GET', `/api/goals/${id}/work`)).json()).work.copy
async function started(text: string): Promise<string> {
  expect((await post(`/api/rooms/${chat}/messages`, { text: `/goal ${text}` })).statusCode).toBe(
    200,
  )
  const id = String(db.sqlite.prepare('SELECT id FROM goals').get()!['id'])
  const { orders, version } = await get(id)
  await request('PUT', `/api/goals/${id}`, { version, orders: { ...orders, end: { kind: 'rounds', rounds: 1 } } }) // prettier-ignore
  expect((await post(`/api/goals/${id}/start`, { version: version + 1 })).statusCode).toBe(200)
  await vi.waitFor(async () => expect(await copyOf(id)).not.toBeNull(), { timeout: 10_000 })
  return id
}
/** Also its last commit is made. */
const over = (id: string) =>
  vi.waitFor(async () => {
    expect((await get(id)).state).toBe('ended')
    expect((await request('GET', `/api/goals/${id}/merge`)).statusCode).toBe(200)
  }, 25_000)

test('merged and pushed only when pressed, only after its end, and the goal remembers it', async () => {
  const id = await started('Never ends. [slow]')
  for (const [method, what] of [['GET', 'merge'], ['GET', 'remote'], ['POST', 'merge'], ['POST', 'push']] as const) // prettier-ignore
    expect((await request(method, `/api/goals/${id}/${what}`, method === 'POST' ? seen : undefined)).json()).toMatchObject({ error: { message: 'This goal is still at work. Wait for its end first.' } }) // prettier-ignore
  await post(`/api/goals/${id}/end`)
  await over(id)
  expect(home.merge).not.toHaveBeenCalled()
  expect(home.push).not.toHaveBeenCalled()

  expect((await request('GET', `/api/goals/${id}/remote`)).json()).toEqual({ remote: false })

  // A refusal leaves it unmerged.
  home.merge.mockRejectedValueOnce(new HttpError(409, 'conflict', 'They clash.'))
  expect((await post(`/api/goals/${id}/merge`, seen)).statusCode).toBe(409)
  expect((await copyOf(id))?.mergedInto).toBeNull()

  const merged = await post(`/api/goals/${id}/merge`, seen)
  expect(merged.json()).toMatchObject({ work: { copy: { branch: 'goal-tidy', mergedInto: 'main' } } }) // prettier-ignore
  expect(home.merge).toHaveBeenLastCalledWith({ root: join(dir, COPY), branch: 'goal-tidy', base: null }, seen) // prettier-ignore
  // The same press again, when its answer got lost.
  expect((await post(`/api/goals/${id}/merge`, seen)).statusCode).toBe(200)
  expect(home.merge).toHaveBeenCalledTimes(2)
  // The person undid the merge, so it is one again.
  home.has.mockResolvedValueOnce(false)
  expect((await post(`/api/goals/${id}/merge`, seen)).statusCode).toBe(200)
  expect(home.merge).toHaveBeenCalledTimes(3)
  expect((await post(`/api/goals/${id}/push`)).statusCode).toBe(201)
  expect(home.push).toHaveBeenCalledWith(expect.anything(), 'main')
})

const copyRow = () =>
  insertRow(db.sqlite, 'work_copies', {
    ...{
      id: COPY,
      job_id: 'j',
      agent_id: 'atlas',
      root: join(dir, COPY),
      source: dir,
      chosen: dir,
    },
    ...{ source_ref: 'agent:atlas', main: 'main', state: 'ready', branch: 'goal-tidy', base: 'b' },
    ...{ made_at: AT, used_at: AT },
  })
const clean = async (id: string) => (await copyOf(id))?.startClean

test('“Start clean” is offered once a commit holds what was only brought along, and is only the person’s', async () => {
  const id = await started('Never ends. [slow]')
  copyRow()
  await post(`/api/goals/${id}/end`)
  await over(id)
  expect(await clean(id)).toBeNull()
  expect((await post(`/api/goals/${id}/start-clean`)).statusCode).toBe(409)
  // Another refusal says nothing of that; this one does, whoever committed it since the last look.
  home.look.mockRejectedValueOnce(new HttpError(409, 'conflict', 'Not on a branch.'))
  await request('GET', `/api/goals/${id}/merge`)
  expect(await clean(id)).toBeNull()
  home.push.mockRejectedValueOnce(new HoldsBrought('It is in a commit.'))
  expect((await post(`/api/goals/${id}/push`)).json()).toMatchObject({ error: { message: 'It is in a commit.' } }) // prettier-ignore
  expect(await clean(id)).toBe('offered')
  expect(startClean).not.toHaveBeenCalled()

  startClean.mockRejectedValueOnce(new HttpError(409, 'conflict', 'Still at work.'))
  expect((await post(`/api/goals/${id}/start-clean`)).statusCode).toBe(409)
  expect(await clean(id)).toBe('offered')
  expect((await post(`/api/goals/${id}/start-clean`)).json()).toMatchObject({ work: { copy: { startClean: 'done' } } }) // prettier-ignore
  expect(startClean).toHaveBeenLastCalledWith(join(dir, COPY))
})

test('a paused goal ends with “Start clean”, and one at work refuses it', async () => {
  const id = await started('Never ends. [slow]')
  copyRow()
  const holds = () => db.sqlite.exec('UPDATE goal_work SET holds_brought = 1')
  holds()
  expect((await post(`/api/goals/${id}/start-clean`)).json()).toMatchObject({ error: { message: 'This goal is still at work. Stop it first.' } }) // prettier-ignore
  await post(`/api/goals/${id}/stop`)
  holds()
  expect((await post(`/api/goals/${id}/start-clean`)).statusCode).toBe(200)
  expect((await get(id)).state).toBe('ended')
  expect(startClean).toHaveBeenCalledTimes(1)
})

test('the old copy goes only after “Start clean”, with what the person was told', async () => {
  const id = await started('Never ends. [slow]')
  copyRow()
  await post(`/api/goals/${id}/end`)
  await over(id)
  db.sqlite.exec('UPDATE goal_work SET holds_brought = 1')
  const remove = (seen: string) => post(`/api/goals/${id}/remove-copy`, { seen })
  expect((await request('GET', `/api/goals/${id}/old-copy`)).statusCode).toBe(409)
  expect((await remove('one')).statusCode).toBe(409)
  await post(`/api/goals/${id}/start-clean`)
  expect((await request('GET', `/api/goals/${id}/old-copy`)).json()).toEqual(LOST) // prettier-ignore
  expect(oldCopy.remove).not.toHaveBeenCalled()
  oldCopy.remove.mockRejectedValueOnce(new HttpError(409, 'unmerged_work', 'It has 3 files.'))
  expect((await remove('one')).json()).toMatchObject({ error: { code: 'unmerged_work', message: 'It has 3 files.' } }) // prettier-ignore
  expect(await clean(id)).toBe('done')
  expect((await remove('two')).json()).toMatchObject({ work: { copy: { startClean: null } } }) // prettier-ignore
  expect(oldCopy.remove).toHaveBeenLastCalledWith(join(dir, COPY), 'two')
  // The same press again, when its answer got lost.
  expect((await remove('two')).statusCode).toBe(200)
  expect(oldCopy.remove).toHaveBeenCalledTimes(2)
})

// docs/bugs/v2.md: after the chat's folder had changed nothing led to the old copy.
test('a copy that a later goal replaced can be removed from the end card, also when nothing in it needs a clean start', async () => {
  const id = await started('Never ends. [slow]')
  copyRow()
  await post(`/api/goals/${id}/end`)
  await over(id)
  expect(await copyOf(id)).toMatchObject({ startClean: null, replaced: false })
  expect((await request('GET', `/api/goals/${id}/old-copy`)).statusCode).toBe(409)
  db.sqlite.prepare('UPDATE work_copies SET set_aside_at = ?').run(AT)
  expect(await copyOf(id)).toMatchObject({ startClean: 'done', replaced: true })
  expect((await post(`/api/goals/${id}/start-clean`)).statusCode).toBe(409)
  expect((await request('GET', `/api/goals/${id}/old-copy`)).json()).toEqual(LOST) // prettier-ignore
  const removed = await post(`/api/goals/${id}/remove-copy`, { seen: 'one' })
  expect(removed.json()).toMatchObject({ work: { copy: { startClean: null, replaced: false } } })
  expect((await post(`/api/goals/${id}/remove-copy`, { seen: 'one' })).statusCode).toBe(200)
})

test('“It’s another file” is committed at once after the end, and can be merged again', async () => {
  const id = await started('Never ends. [slow]')
  const save = () => post(`/api/goals/${id}/save-file`, { path: 'notes.md' })
  await post(`/api/goals/${id}/stop`)
  saveName.mockResolvedValueOnce({ saved: SAVED, before: 'old' })
  expect((await save()).statusCode).toBe(200)
  expect(saveName.mock.lastCall!.slice(2)).toEqual(['notes.md', null])
  await post(`/api/goals/${id}/end`)
  await over(id)
  await post(`/api/goals/${id}/merge`, seen)
  const notSaved = JSON.stringify([{ path: 'notes.md', canSave: true }])
  db.sqlite.prepare('UPDATE goal_work SET not_saved = ?').run(notSaved)
  saveName.mockRejectedValueOnce(new HttpError(409, 'conflict', 'It has that text.'))
  expect((await save()).statusCode).toBe(409)
  const work = async () => (await request('GET', `/api/goals/${id}/work`)).json()
  expect(await work()).toMatchObject({ work: { notSaved: [{ path: 'notes.md' }], copy: { mergedInto: 'main' } } }) // prettier-ignore
  saveName.mockResolvedValueOnce({ saved: SAVED, before: 'old' })
  expect((await save()).json()).toMatchObject({ work: { notSaved: [], copy: { mergedInto: null } } }) // prettier-ignore
  expect(saveName.mock.lastCall![3]).toMatch(/after its end/)
})

test('nobody but the person may press them', async () => {
  for (const [method, what] of [['GET', 'merge'], ['POST', 'merge'], ['POST', 'push'], ['POST', 'start-clean'], ['GET', 'old-copy'], ['POST', 'remove-copy'], ['POST', 'save-file']] as const) // prettier-ignore
    expect((await app.inject({ method, url: `/api/goals/x/${what}`, headers: { 'x-score-client': '1' }, ...(method === 'POST' ? { payload: seen } : {}) })).statusCode).toBeGreaterThanOrEqual(401) // prettier-ignore
  expect(home.look).not.toHaveBeenCalled()
})
