import {
  chmodSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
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

const makeFolder = (id: string) => world.request('POST', `/api/agents/${id}/profile/workspace`, {})
const setFolder = (id: string, workspace: string | null) =>
  world.request('PATCH', `/api/agents/${id}/profile`, { workspace })

test('"Make a folder" gives back the folder that Score made for this agent, with what is in it (NEW U1-22c)', async () => {
  const folder = String((await made('writer', own)).workspace)
  writeFileSync(join(folder, 'work.md'), 'work')
  expect((await setFolder('writer', null)).json()).toMatchObject({ workspace: null })
  expect((await makeFolder('writer')).json()).toMatchObject({ workspace: folder })
  expect(readdirSync(folder)).toEqual(['work.md'])
  // Also a second time: the record stays.
  await setFolder('writer', null)
  expect((await makeFolder('writer')).statusCode).toBe(200)
})

test('it gives back no folder that only has the same name, or that another agent works in (U22-i)', async () => {
  const folder = String((await made('writer', own)).workspace)
  await made('second', { workspace: folder })
  await setFolder('writer', null)
  const no = [422, 'workspace_unavailable']
  expect(refusal(await makeFolder('writer')).slice(0, 2)).toEqual(no)
  await setFolder('second', null)
  // Somebody put another folder in its place.
  renameSync(folder, `${folder}-old`)
  mkdirSync(folder)
  writeFileSync(join(folder, 'mine.md'), 'mine')
  expect(refusal(await makeFolder('writer')).slice(0, 2)).toEqual(no)
  // A link to the real one is no folder of Score's either.
  rmSync(folder, { recursive: true })
  symlinkSync(`${folder}-old`, folder)
  expect(refusal(await makeFolder('writer')).slice(0, 2)).toEqual(no)
  expect(await profile()).toMatchObject({ workspace: null })
  // The very folder, back in its place, is.
  rmSync(folder)
  renameSync(`${folder}-old`, folder)
  expect((await makeFolder('writer')).json()).toMatchObject({ workspace: folder })
})

/** Breaks one write of the server once: what a crash or a full disk does there. */
async function broken(when: string, work: () => Promise<unknown>) {
  const { sqlite } = world.env.db
  sqlite.exec(`CREATE TRIGGER broken BEFORE ${when} BEGIN SELECT RAISE(ABORT, 'broken'); END`)
  try {
    await work()
  } finally {
    sqlite.exec('DROP TRIGGER broken')
  }
}

test('a folder that was made but not stored is given back by "Make a folder" (RT.U1-24g)', async () => {
  // Right after it was made, before anything says which folder it is; and one step later.
  for (const [id, when] of [
    ['writer', "INSERT ON agent_folders WHEN NEW.inode <> ''"],
    ['second', 'UPDATE OF workspace ON agent_profiles'],
  ] as const) {
    await broken(when, async () => {
      expect(await made(id, own)).toMatchObject({
        ...{ workspace: null, folderProblem: 'Score can’t make a folder for it.' },
      })
    })
    expect(readdirSync(join(base(), id))).toEqual([])
    expect((await makeFolder(id)).json()).toMatchObject({ workspace: join(base(), id) })
    // From here on it is known as any other.
    writeFileSync(join(base(), id, 'work.md'), 'work')
    await setFolder(id, null)
    expect((await makeFolder(id)).statusCode).toBe(200)
  }
})

test('only the empty folder of that very plan is taken for it, never one with anything in it (RT.U1-24g)', async () => {
  const no = [422, 'workspace_unavailable']
  const folder = join(base(), 'writer')
  await broken("INSERT ON agent_folders WHEN NEW.inode <> ''", () => made('writer', own))
  writeFileSync(join(folder, 'mine.md'), 'mine')
  expect(refusal(await makeFolder('writer')).slice(0, 2)).toEqual(no)
  rmSync(folder, { recursive: true })
  mkdirSync(folder, { mode: 0o755 })
  expect(refusal(await makeFolder('writer')).slice(0, 2)).toEqual(no)
  rmSync(folder, { recursive: true })
  mkdirSync(join(base(), 'real'), { mode: 0o700 })
  symlinkSync(join(base(), 'real'), folder)
  expect(refusal(await makeFolder('writer')).slice(0, 2)).toEqual(no)
  // Nothing there at all: a new one.
  rmSync(folder)
  expect((await makeFolder('writer')).json()).toMatchObject({ workspace: folder })
})

test('after a folder couldn’t be made, one that somebody makes there later is theirs (RT.U1-24g)', async () => {
  mkdirSync(base(), { mode: 0o500 })
  expect(await made('writer', own)).toMatchObject({ workspace: null })
  chmodSync(base(), 0o700)
  mkdirSync(join(base(), 'writer'), { mode: 0o700 })
  expect(refusal(await makeFolder('writer')).slice(0, 2)).toEqual([422, 'workspace_unavailable'])
})
