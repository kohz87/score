import { GoalCommandsSchema, GoalViewSchema, type Message } from '@score/contract'
import fc from 'fast-check'
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, onTestFinished, test } from 'vitest'
import { SecurityPassword } from '../../src/auth/security-password.ts'
import { problemOf } from '../../src/domain/goals/orders.ts'
import { goalView } from '../../src/domain/goals/view.ts'
import { listRefusal } from '../../src/runtimes/coding/long-work/list-rule.ts'
import {
  goalCommands,
  goalFolder,
  prepareCommands,
} from '../../src/runtimes/coding/long-work/goal-list.ts'
import {
  addAgent,
  app,
  beforeEachHarness,
  db,
  headers,
  home,
  makeRoom,
  request,
  workspace,
} from './coding-units-runtime-helpers.ts'
import { count, nothingLeft, reboot } from './coding-long-helpers.ts'

// Decision 245, LS-f: what Score itself runs for "Done when" of a goal is a list that only the person fills.

const PASSWORD = 'a made-up pass phrase'
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148'
const at = (agent = 'coder') => `/api/coding-agents/${agent}/goal-commands`
beforeEach(async () => {
  await beforeEachHarness()
  await new SecurityPassword(home).set(PASSWORD, undefined)
  await reboot()
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
})
afterEach(nothingLeft)

const here = () => realpathSync(workspace)
const add = (
  command: unknown,
  password: unknown = PASSWORD,
  folder: unknown = here(),
  runs = 'check',
) => request('POST', at(), { command, folder, password, runs })
const list = async (agent?: string) =>
  GoalCommandsSchema.parse((await request('GET', at(agent))).json())
async function chat() {
  const { directs } = (await request('GET', '/api/rooms')).json<{
    directs: { id: string; leadAgentId: string | null }[]
  }>()
  return directs.find(({ leadAgentId }) => leadAgentId === 'coder')!.id
}

test('nobody adds one without the password, or from a phone', async () => {
  const wrong = fc.oneof(
    fc.constantFrom<unknown>('', PASSWORD.toUpperCase(), `${PASSWORD} `, null, true, [PASSWORD]),
    fc.string({ maxLength: 40 }).filter((word) => word !== PASSWORD),
  )
  await fc.assert(
    fc.asyncProperty(wrong, async (password) => {
      expect((await add('npm test', password)).statusCode).toBeGreaterThanOrEqual(400)
      expect(count('goal_commands')).toBe(0)
    }),
    { numRuns: 40 },
  )
  await reboot()
  const payload = { command: 'npm test', folder: here(), password: PASSWORD, runs: 'check' }
  const phone = { ...headers, 'user-agent': PHONE }
  const said = await app.inject({ method: 'POST', url: at(), payload, headers: phone })
  expect(said.statusCode).toBe(403)
  const stranger = { 'x-score-client': 'web' }
  for (const method of ['GET', 'POST'] as const)
    expect((await app.inject({ method, url: at(), ...(method === 'POST' ? { payload } : {}), headers: stranger })).statusCode).toBe(401) // prettier-ignore
  expect(count('goal_commands')).toBe(0)
  expect((await add('npm test')).statusCode).toBe(200)
})

test('the list belongs to the project: other agents there have it, and a link to it is the same place', async () => {
  const beside = mkdtempSync(join(tmpdir(), 'score-link-'))
  onTestFinished(() => rmSync(beside, { recursive: true, force: true }))
  symlinkSync(here(), join(beside, 'link'))
  await addAgent({ id: 'dex', name: 'Dex', runtime: 'codex', workspace: join(beside, 'link') })
  await add('npm test')
  await add('npm test')
  await add('make lint')
  expect((await list('dex')).commands).toEqual((await list()).commands)
  expect((await list()).commands).toMatchObject([
    { command: 'npm test', folder: here() },
    { command: 'make lint' },
  ])
  expect((await add('npm test', PASSWORD, '/tmp')).body).toContain('doesn’t work in that folder')
  for (const command of ['git push', 'npm test && make', 'rm -rf build', 'npm test '])
    expect((await add(command)).statusCode, command).toBe(422)
  const id = (await list()).commands[0]?.id
  await request('DELETE', `${at('dex')}/${id}`)
  expect((await list()).commands).toMatchObject([{ command: 'make lint' }])
  expect(() => db.sqlite.exec('UPDATE goal_commands SET removed_at = NULL')).toThrow('stays')
  expect((await request('GET', at('nobody'))).statusCode).toBe(404)
})

test('what prepares a copy is on the same list, by the same rules, and is no command of “Done when”', async () => {
  const start = (command: string, password = PASSWORD) => add(command, password, here(), 'start')
  expect((await start('npm run generate', 'wrong')).statusCode).toBe(403)
  expect((await start('git push')).statusCode).toBe(422)
  expect((await add('npm test', PASSWORD, here(), 'always')).statusCode).toBe(400)
  // Only a script that is there.
  expect((await start('npm run generate')).statusCode).toBe(422)
  writeFileSync(join(workspace, 'package.json'), '{"scripts":{"generate":"node make.mjs"}}')
  await start('npm run generate')
  await start('npm test')
  await add('npm test')
  expect((await list()).commands.map(({ command, runs }) => [command, runs])).toEqual([
    ['npm run generate', 'start'],
    ['npm test', 'start'],
    ['npm test', 'check'],
  ])
  const { id } = db.sqlite.prepare("SELECT j.id FROM jobs j JOIN rooms r ON r.id = j.room_id WHERE r.id = ? LIMIT 1").get(await chat()) as { id: string } // prettier-ignore
  expect(prepareCommands(db.sqlite, 'coder', id)).toEqual(['npm run generate', 'npm test'])
  expect(goalCommands(db.sqlite, 'coder', id)).toEqual(['npm test'])
  expect(() => db.sqlite.exec("UPDATE goal_commands SET runs = 'check'")).toThrow('cannot change')
})

test('property: a goal is offered exactly what was added, and starts with nothing else', async () => {
  const roomId = await chat()
  const said = await request('POST', `/api/rooms/${roomId}/messages`, { text: '/goal Tidy up' })
  const part = said.json<{ message: Message }>().message.parts.find(({ kind }) => kind === 'goal')
  const id = part?.kind === 'goal' ? part.goalId : ''
  const read = async () =>
    GoalViewSchema.parse((await request('GET', `/api/goals/${id}`)).json<{ goal: unknown }>().goal)
  const { jobId, orders } = await read()
  const services = { commands: goalCommands, commandsIn: goalFolder }
  const offers = () => db.read((sqlite) => goalView(sqlite, id, services)).offers
  expect(offers()).toMatchObject({ commands: [], commandsIn: here() })
  const word = fc.constantFrom(
    'npm',
    'test',
    'run',
    'push',
    '-rf',
    '&&',
    'check',
    'Test',
    '"a"',
    '',
  )
  const odd = fc.array(word, { minLength: 1, maxLength: 4 }).map((words) => words.join(' '))
  const added = new Set<string>()
  await fc.assert(
    fc.asyncProperty(odd, odd, async (command, other) => {
      const { statusCode } = await add(command)
      const taken = command !== '' && listRefusal(command) === null
      expect(statusCode === 200, command).toBe(taken)
      if (taken) added.add(command)
      const now = goalCommands(db.sqlite, 'coder', jobId)
      expect([...now].sort()).toEqual([...added].sort())
      const doneWhen = [{ id: 'c', kind: 'command' as const, words: other }]
      const last = { services, jobId, round: 0, now: '2026-12-28T10:00:00.000Z' }
      const problem = problemOf(db.sqlite, { ...orders, doneWhen }, last)
      expect(problem === null).toBe(added.has(other))
    }),
    { numRuns: 40 },
  )
  expect(new Set(offers().commands)).toEqual(added)
  expect(goalFolder(db.sqlite, 'nobody', jobId)).toBeNull()
  expect(goalCommands(db.sqlite, 'nobody', jobId)).toEqual([])
})
