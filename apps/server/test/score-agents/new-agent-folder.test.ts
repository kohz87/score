import { mkdirSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  create,
  made,
  profile,
  refusal,
  scoreAgentsSuite,
  team,
  world,
} from './score-agents-helpers.ts'

// RT.U1-21: a new Score agent has a folder of its own from the start, unless the person chose another or none.

scoreAgentsSuite()
const own = { workspace: undefined }
const base = () => join(realpathSync(world.workspace), 'agents')

test('a new agent gets a folder of its own that only its owner can open (RT.U1-21a)', async () => {
  const agent = await made('writer', own)
  const folder = join(base(), 'writer')
  expect(agent).toMatchObject({ workspace: folder, folderProblem: null, sandbox: 'docker' })
  expect(await profile()).toMatchObject({ workspace: folder })
  expect(statSync(folder).mode & 0o777).toBe(0o700)
  expect(readdirSync(folder)).toEqual([])
  // Nothing else about what it may do is wider than before.
  expect(await profile()).toMatchObject({ network: false, screen: false })
  // "Make a folder" is no problem for an agent that has its own.
  const again = await world.request('POST', '/api/agents/writer/profile/workspace', {})
  expect(again.json()).toMatchObject({ workspace: folder })
})

test('a lost answer that is asked for again makes one agent and one folder', async () => {
  const first = await create('writer', own, 'key-1')
  const again = await create('writer', own, 'key-1')
  expect([again.statusCode, again.json()]).toEqual([201, first.json()])
  expect(readdirSync(base())).toEqual(['writer'])
})

test('another folder is taken as its real path, and none makes none', async () => {
  const real = realpathSync(world.workspace)
  mkdirSync(join(real, 'project'))
  symlinkSync(join(real, 'project'), join(real, 'link'))
  expect(await made('writer', { workspace: join(real, 'link') })).toMatchObject({
    ...{ workspace: join(real, 'project'), folderProblem: null },
  })
  expect(await made('second', { workspace: null })).toMatchObject({
    ...{ workspace: null, folderProblem: null },
  })
  expect(() => statSync(base())).toThrow()
})

test('a folder that no agent may have is refused, and no agent is made', async () => {
  for (const workspace of [world.env.home, '/', 'inner', join(world.workspace, 'missing')])
    expect(refusal(await create('writer', { workspace })).slice(0, 2)).toEqual([
      ...[422, 'workspace_unavailable'],
    ])
  expect((await create('writer', { workspace: '' })).statusCode).toBe(400)
  expect((await team()).map(({ id }) => id)).not.toContain('writer')
})

test('a folder that is there already is never taken over: the agent is made and says why', async () => {
  const theirs = join(base(), 'writer')
  mkdirSync(theirs, { recursive: true, mode: 0o755 })
  writeFileSync(join(theirs, 'mine.md'), 'mine')
  const agent = await made('writer', own)
  expect(agent).toMatchObject({ workspace: null, folderProblem: expect.stringContaining(theirs) })
  expect(await profile()).toMatchObject({ workspace: null })
  expect(readdirSync(theirs)).toEqual(['mine.md'])
  expect(statSync(theirs).mode & 0o777).toBe(0o755)
})

test('a folder that can’t be made doesn’t stop the agent, and no path of the error is lost', async () => {
  // A file stands where the folders of the agents would be.
  writeFileSync(base(), 'x')
  const agent = await made('writer', own)
  expect(agent.workspace).toBeNull()
  expect(agent.folderProblem).toMatch(/\w/)
  expect((await team()).map(({ id }) => id)).toContain('writer')
})

test('an agent that runs on this computer gets no folder without the password (RT.U1-21a)', async () => {
  // Nobody can make one with `local` today: the row is changed between the agent and its folder.
  world.env.db.sqlite.exec(
    `CREATE TRIGGER made_local AFTER INSERT ON agent_profiles
     BEGIN UPDATE agent_profiles SET sandbox = 'local' WHERE id = NEW.id; END`,
  )
  const agent = await made('writer', own)
  expect(agent).toMatchObject({
    ...{ workspace: null, folderProblem: expect.stringContaining('security password') },
  })
  expect(() => statSync(base())).toThrow()
})
