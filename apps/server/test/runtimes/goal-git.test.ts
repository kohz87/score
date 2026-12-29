import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import type { GoalGit, GoalGitLook } from '@score/contract'
import { beforeEach, expect, test, vi } from 'vitest'
import { gitWords } from '../../src/code/copies/copy-words.ts'
import type { GoalGitPlace } from '../../src/domain/goals/work/place.ts'
import { HttpError } from '../../src/errors.ts'
import { fakeGoalPlace } from '../../src/fake/goal-place.ts'
import { isMadeByScore, noteNewFolder } from '../../src/workspace/made-folders.ts'
import { addAgent, app, db, dir, rebootWith, request, setupCodingRuntime } from './coding-runtime-helpers.ts' // prettier-ignore

// Decision 258 over HTTP, with a made-up Git: before Start, by the person's press, and in a pause. With real Git: code/git-setup/.

setupCodingRuntime()
const now = { git: { state: 'none' } as GoalGit, made: { state: 'none' } as GoalGit }
const seen = 'a'.repeat(64)
const look: GoalGitLook = {
  ...{ folder: '~/projects/website', names: ['.gitignore', 'src/a.ts', 'src/b.ts'], maybe: [] },
  ...{
    out: [{ name: '.env', count: 1, why: 'key', isLoose: false, canSave: true, isSaved: false }],
    outMore: 0,
  },
  ...{ list: 'new', isSure: true, seen },
}
const git = {
  stateOf: vi.fn<GoalGitPlace['stateOf']>(async () => now.git),
  look: vi.fn<GoalGitPlace['look']>(async () => look),
  setUp: vi.fn<GoalGitPlace['setUp']>(async (_, was) => {
    if (was !== seen) return { state: 'changed', look }
    now.git = { state: 'ready' }
    now.made = now.git
    return { state: 'set', files: 3, out: 1, loose: [] }
  }),
}
let id: string
let version: number
beforeEach(async () => {
  now.git = now.made = { state: 'none' }
  for (const one of Object.values(git)) one.mockClear()
  await rebootWith({
    goalPlace: (db) => {
      const place = fakeGoalPlace(db)
      return {
        ...{ ...place, git },
        look: async () => ({ ...(await place.look({ jobId: '', agentId: '' })), git: now.git }),
        make: async (...of) => {
          const missing = gitWords(now.made)
          if (missing !== null) throw new HttpError(409, 'conflict', missing)
          return place.make(...of)
        },
      }
    },
  })
  mkdirSync(join(dir, 'atlas'))
  await addAgent({ id: 'atlas', name: 'Atlas', runtime: 'codex', workspace: join(dir, 'atlas') })
  const { directs } = (await request('GET', '/api/rooms')).json<{ directs: { id: string }[] }>()
  await request('POST', `/api/rooms/${directs[0]!.id}/messages`, {
    text: '/goal Never ends. [slow]',
  })
  id = String(db.sqlite.prepare('SELECT id FROM goals').get()!['id'])
  version = (await goal()).version
})
const goal = async () => (await request('GET', `/api/goals/${id}`)).json<{ goal: { state: string; version: number; paused: { reason: string; note: string } | null } }>().goal // prettier-ignore
const start = () => request('POST', `/api/goals/${id}/start`, { version })
const SAY = 'This folder has no Git yet, and a goal needs it to work in a copy. Press “Set up Git here” first.' // prettier-ignore

test('without Git the card says so and Start is refused with what to do; after the press it starts', async () => {
  expect((await request('GET', `/api/goals/${id}/place`)).json()).toMatchObject({ git: { state: 'none' }, notes: [] }) // prettier-ignore
  const refused = await start()
  expect([refused.statusCode, refused.json<{ error: { message: string } }>().error.message]).toEqual([409, SAY]) // prettier-ignore
  expect((await goal()).state).toBe('filling')
  expect((await request('POST', `/api/goals/${id}/git/look`, { save: ['.env'] })).json()).toEqual(
    look,
  )
  // The choices go with both.
  expect(git.look.mock.lastCall?.[1]).toEqual({ save: new Set(['.env']), leave: new Set() })
  // Something else than was shown: nothing is done, and it is shown again.
  expect((await request('POST', `/api/goals/${id}/git`, { seen: 'b'.repeat(64) })).json()).toEqual({ state: 'changed', look }) // prettier-ignore
  expect((await start()).statusCode).toBe(409)
  expect((await request('POST', `/api/goals/${id}/git`, { seen, leave: ['src/a.ts'] })).json()).toEqual({ state: 'set', files: 3, out: 1, loose: [] }) // prettier-ignore
  expect(git.setUp.mock.lastCall?.slice(1)).toEqual([seen, { save: new Set(), leave: new Set(['src/a.ts']) }]) // prettier-ignore
  expect((await start()).statusCode).toBe(200)
  // Its folder is in use now.
  expect((await request('POST', `/api/goals/${id}/git`, { seen })).statusCode).toBe(409)
  await request('POST', `/api/goals/${id}/end`)
})

test('Git that went away before the copy was made: the pause says what to do, and nothing of an answer (BUG LW-g-1)', async () => {
  now.git = { state: 'ready' }
  expect((await start()).statusCode).toBe(200)
  await vi.waitFor(async () => expect((await goal()).state).toBe('paused'), { timeout: 10_000 })
  expect((await goal()).paused).toMatchObject({ reason: 'problem', note: SAY })
  // The row is on the paused card too.
  now.git = { state: 'none' }
  expect((await request('POST', `/api/goals/${id}/git`, { seen })).statusCode).toBe(200)
  expect((await request('POST', `/api/goals/${id}/go-on`)).statusCode).toBe(200)
  await vi.waitFor(async () => expect((await goal()).state).toBe('running'), { timeout: 10_000 })
  await request('POST', `/api/goals/${id}/end`)
})

test('only a paired browser sees or presses it', async () => {
  for (const at of ['git', 'git/look']) {
    const url = `/api/goals/${id}/${at}`
    const answer = await app.inject({ method: 'POST', url, payload: at === 'git' ? { seen } : {} })
    expect([401, 403]).toContain(answer.statusCode)
  }
  expect(git.look).not.toHaveBeenCalled()
  expect(git.setUp).not.toHaveBeenCalled()
})

test('Score knows which folders it made: by the folder itself, not by its name', async () => {
  // The usual place of fake mode is one for all tests, so the name is a new one.
  const birch = `birch-${randomUUID().slice(0, 8)}`
  await addAgent({ id: birch, name: 'Birch', runtime: 'codex', workspace: undefined })
  const folderOf = (agent: string) =>
    String(db.sqlite.prepare('SELECT workspace FROM coding_agents WHERE id = ?').get(agent)!['workspace']) // prettier-ignore
  const made = folderOf(birch)
  expect(existsSync(made)).toBe(true)
  expect(await isMadeByScore(db, made)).toBe(true)
  expect(await isMadeByScore(db, folderOf('atlas'))).toBe(false)
  // Another folder of the same name.
  rmdirSync(made)
  expect(await isMadeByScore(db, made)).toBe(false)
  mkdirSync(join(dir, 'x'))
  mkdirSync(made)
  expect(await isMadeByScore(db, made)).toBe(false)
  await noteNewFolder(db, made, '2026-12-29T00:00:00.000Z')
  expect(await isMadeByScore(db, made)).toBe(true)
  rmdirSync(made)
})

test('a folder without a record, or with one of another folder, is never Score’s, wherever it lies (BUG LW-g-3)', async () => {
  const folder = join(dir, 'usual', 'atlas')
  mkdirSync(folder, { recursive: true })
  expect(await isMadeByScore(db, folder)).toBe(false)
  await noteNewFolder(db, folder, '2026-12-29T00:00:00.000Z')
  expect(await isMadeByScore(db, folder)).toBe(true)
  rmdirSync(folder)
  // Another one in between, so that the disk can't give the same number again.
  mkdirSync(join(dir, 'between'))
  mkdirSync(folder)
  expect(await isMadeByScore(db, folder)).toBe(false)
})
