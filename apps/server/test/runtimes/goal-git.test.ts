import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import type { GoalGit, GoalGitLook } from '@score/contract'
import { beforeEach, expect, test, vi } from 'vitest'
import { folderOfChat } from '../../src/code/copies/copy-chat.ts'
import { gitWords } from '../../src/code/copies/copy-words.ts'
import type { GoalGitPlace, WorkChat } from '../../src/domain/goals/work/place.ts'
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
const [looked, made] = [vi.fn<(chat: WorkChat) => void>(), vi.fn<(chat: WorkChat) => void>()]
let id: string
let version: number
beforeEach(async () => {
  now.git = now.made = { state: 'none' }
  for (const one of [...Object.values(git), looked, made]) one.mockClear()
  await rebootWith({
    goalPlace: (db) => {
      const place = fakeGoalPlace(db)
      return {
        ...{ ...place, git },
        look: async (chat) => {
          looked(chat)
          return { ...(await place.look(chat)), git: now.git }
        },
        make: async (...of) => {
          made(of[0])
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

test('the agent whose folder is shown goes with each question, also before the card is kept; one that can’t start is refused', async () => {
  mkdirSync(join(dir, 'birch'))
  await addAgent({ id: 'birch', name: 'Birch', runtime: 'codex', workspace: join(dir, 'birch') })
  expect((await request('GET', `/api/goals/${id}/place?starts=birch`)).statusCode).toBe(200)
  expect(looked).toHaveBeenLastCalledWith(expect.objectContaining({ agentId: 'birch' }))
  await request('GET', `/api/goals/${id}/place`)
  expect(looked).toHaveBeenLastCalledWith(expect.objectContaining({ agentId: 'atlas' }))
  await request('POST', `/api/goals/${id}/git/look`, { starts: 'birch' })
  expect(git.look.mock.lastCall?.[0]).toMatchObject({ agentId: 'birch' })
  await request('POST', `/api/goals/${id}/git`, { starts: 'birch', seen: 'b'.repeat(64) })
  expect(git.setUp.mock.lastCall?.[0]).toMatchObject({ agentId: 'birch' })
  const before = git.setUp.mock.calls.length
  const refused = await request('POST', `/api/goals/${id}/git`, { starts: 'nobody', seen })
  expect([refused.statusCode, git.setUp.mock.calls.length]).toEqual([409, before])
})

// docs/bugs/v2.md: "Go on" worked in the folder that the room had at Start, and Git was set up in the one it has now.
test('in a room: a goal that paused for missing Git goes on in the folder that the room has by then', async () => {
  await request('POST', `/api/goals/${id}/end`)
  const folderOf = async (name: string) => {
    mkdirSync(join(dir, name))
    return (await request('POST', '/api/workspaces', { name, path: join(dir, name) })).json<{ id: string }>().id // prettier-ignore
  }
  const [first, second] = [await folderOf('first'), await folderOf('second')]
  const { id: room } = (await request('POST', '/api/rooms', { name: 'site', leadAgentId: 'atlas' })).json<{ id: string }>() // prettier-ignore
  const use = (workspaceId: string) => request('PUT', `/api/rooms/${room}/workspace`, { workspaceId }) // prettier-ignore
  expect((await use(first)).statusCode).toBe(200)
  expect((await request('POST', `/api/rooms/${room}/messages`, { text: '/goal Never ends. [slow]' })).statusCode).toBe(200) // prettier-ignore
  id = String(db.sqlite.prepare("SELECT id FROM goals WHERE state = 'filling'").get()!['id'])
  version = (await goal()).version
  now.git = { state: 'ready' }
  expect((await start()).statusCode).toBe(200)
  await vi.waitFor(async () => expect((await goal()).state).toBe('paused'), { timeout: 10_000 })
  expect((await goal()).paused).toMatchObject({ reason: 'problem', note: SAY })
  const refNow = () => folderOfChat(db.sqlite, made.mock.lastCall![0]).ref
  expect(refNow()).toBe(`project:${first}`)
  const told = db.sqlite.prepare("SELECT count(*) AS n FROM events WHERE type = 'goal.changed'")
  const before = Number(told.get()!['n'])
  expect((await use(second)).statusCode).toBe(200)
  // The card on the screen shows the other folder, and asks for its Git.
  expect(Number(told.get()!['n'])).toBe(before + 1)
  now.made = { state: 'ready' }
  made.mockClear()
  expect((await request('POST', `/api/goals/${id}/go-on`)).statusCode).toBe(200)
  await vi.waitFor(() => expect(made).toHaveBeenCalled(), { timeout: 10_000 })
  expect(refNow()).toBe(`project:${second}`)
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
