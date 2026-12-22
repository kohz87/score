import {
  AgentDetailSchema,
  SkillsResponseSchema,
  TeamSkillSchema,
  TeamSkillsResponseSchema,
} from '@score/contract'
import { expect, test } from 'vitest'
import {
  create,
  createCoder,
  made,
  refusal,
  scoreAgentsSuite,
  team,
  world,
} from '../score-agents/score-agents-helpers.ts'
import { main, skillFiles } from './skills-helpers.ts'

scoreAgentsSuite()

const put = (name: string, body: object, key?: string) =>
  world.request('PUT', `/api/skills/${name}`, body, key)
const all = async () =>
  TeamSkillsResponseSchema.parse((await world.request('GET', '/api/skills')).json()).items
const skillsOf = async (id: string) =>
  SkillsResponseSchema.parse((await world.request('GET', `/api/agents/${id}/skills`)).json()).items

test('a skill is added, read, changed, given to an agent and removed', async () => {
  await made('writer')
  const files = skillFiles('notes', 'Be brief.', ['references/a b.md', 'é\r\n'])
  const added = await put('notes', { files }, 'k1')
  expect(added.statusCode, added.body).toBe(200)
  const skill = TeamSkillSchema.parse(added.json())
  expect(skill).toMatchObject({ name: 'notes', agents: [] })
  expect(skill.files.at(-1)).toEqual({ path: 'references/a b.md', bytes: 4 })
  // Sent twice with one key: once done, and the same answer.
  expect((await put('notes', { files }, 'k1')).json()).toEqual(skill)
  expect(refusal(await put('notes', { files }))).toEqual([
    409,
    'conflict',
    'The team already has a skill with this name.',
  ])
  const read = (path: string) =>
    world.request('GET', `/api/skills/notes/files?path=${encodeURIComponent(path)}`)
  expect((await read('references/a b.md')).json()).toEqual(files[1])
  for (const path of ['../notes/SKILL.md', '/etc/hostname', 'references'])
    expect((await read(path)).statusCode).toBe(404)

  expect(await skillsOf('writer')).toEqual([{ name: 'notes', enabled: false }])
  const on = await world.request('POST', '/api/agents/writer/skills', { name: 'notes' }, 'k2')
  expect(on.json()).toEqual({ items: [{ name: 'notes', enabled: true }] })
  expect((await all())[0]!.agents).toEqual(['writer'])
  const next = await put('notes', { files: skillFiles('notes', 'New'), baseDigest: skill.digest })
  expect(next.json()).toMatchObject({ agents: ['writer'], files: [{ path: 'SKILL.md' }] })
  expect((await put('notes', { files, baseDigest: skill.digest })).statusCode).toBe(409)

  const off = (enabled: boolean, name = 'notes') =>
    world.request('PATCH', `/api/agents/writer/skills/${name}`, { enabled })
  expect((await off(false)).json()).toEqual({ name: 'notes', enabled: false })
  expect((await off(true)).json()).toEqual({ name: 'notes', enabled: true })
  const unknown = [404, 'not_found', 'Add this skill to the team first.']
  expect(refusal(await off(true, 'other'))).toEqual(unknown)
  expect(
    refusal(await world.request('POST', '/api/agents/writer/skills', { name: 'other' })),
  ).toEqual(unknown)

  const gone = await world.request('DELETE', '/api/skills/notes', undefined, 'k3')
  expect(gone.json()).toEqual({ name: 'notes' })
  expect((await world.request('DELETE', '/api/skills/notes', undefined, 'k3')).json()).toEqual({
    name: 'notes',
  })
  expect((await world.request('DELETE', '/api/skills/notes')).statusCode).toBe(404)
  expect([await all(), await skillsOf('writer')]).toEqual([[], []])
})

test('no Hermes is asked about a Score agent’s skills, and nobody else gets the team’s', async () => {
  await made('writer')
  await put('notes', { files: skillFiles('notes') })
  const before = await skillsOf('builder')
  expect(before.map(({ name }) => name)).not.toContain('notes')
  world.hermesCalls.length = 0
  await world.request('POST', '/api/agents/writer/skills', { name: 'notes' })
  await world.request('PATCH', '/api/agents/writer/skills/notes', { enabled: false })
  await skillsOf('writer')
  expect(world.hermesCalls).toEqual([])
  // A Hermes agent's skill is still Hermes' own, and a Codex agent has none.
  expect((await createCoder('coder')).statusCode).toBe(201)
  const refused = await world.request('POST', '/api/agents/coder/skills', { name: 'notes' })
  expect(refused.statusCode).toBeGreaterThanOrEqual(400)
  expect(await skillsOf('builder')).toEqual(before)
  expect((await all())[0]!.agents).toEqual([])
  await world.request('POST', '/api/agents/writer/skills', { name: 'notes' })
  await world.request('DELETE', '/api/score-agents/writer')
  expect((await all())[0]!.agents).toEqual([])
  expect((await team()).map(({ id }) => id)).not.toContain('writer')
})

// Fixed bugs: the agent's page listed no skills, whatever was turned on; and a removed agent's ticks stayed.
test('an agent’s detail lists its skills, and a removed agent leaves no tick behind', async () => {
  const listed = async (id: string) =>
    AgentDetailSchema.parse((await world.request('GET', `/api/agents/${id}`)).json()).skills
  await made('writer')
  await made('editor')
  await put('notes', { files: skillFiles('notes') })
  expect(await listed('writer')).toEqual([])
  for (const id of ['writer', 'editor'])
    await world.request('POST', `/api/agents/${id}/skills`, { name: 'notes' })
  expect(await listed('writer')).toEqual([{ name: 'notes', enabled: true }])
  await world.request('PATCH', '/api/agents/writer/skills/notes', { enabled: false })
  expect(await listed('writer')).toEqual([])
  await world.request('PATCH', '/api/agents/writer/skills/notes', { enabled: true })
  expect((await world.request('DELETE', '/api/score-agents/writer')).statusCode).toBe(204)
  expect(world.env.db.sqlite.prepare('SELECT agent_id FROM score_skill_agents').all()).toEqual([
    { agent_id: 'editor' },
  ])
})

test('a key or a hidden character in a skill is refused and stored nowhere', async () => {
  const key = `sk-${'aB3dE5gH7jK9'.repeat(4)}`
  for (const [sent, text, why] of [
    ['key-1', `Use ${key}`, /^“a\.md” holds what looks like a key or password/],
    ['key-2', 'Marked\u{E0041} text', /^“a\.md” has characters that can’t be seen/],
  ] as const) {
    const answer = await put('notes', { files: skillFiles('notes', 'x', ['a.md', text]) }, sent)
    expect(refusal(answer)).toEqual([422, expect.any(String), expect.stringMatching(why)])
    expect(answer.body).not.toContain(key)
  }
  const { sqlite } = world.env.db
  const tables = sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all()
  for (const { name } of tables as { name: string }[])
    expect(JSON.stringify(sqlite.prepare(`SELECT * FROM "${name}"`).all()), name).not.toMatch(
      /aB3dE5|Marked/,
    )
  expect(await all()).toEqual([])
})

test('without a paired browser nothing is written', async () => {
  await create('writer')
  await put('notes', { files: skillFiles('notes') })
  const tries = [
    ['PUT', '/api/skills/other', { files: skillFiles('other') }],
    ['DELETE', '/api/skills/notes', undefined],
    ['POST', '/api/agents/writer/skills', { name: 'notes' }],
    ['PATCH', '/api/agents/writer/skills/notes', { enabled: true }],
  ] as const
  for (const [method, url, payload] of tries) {
    const headers = { 'x-score-client': 'web' }
    const answer = await world.app.inject({ method, url, headers, ...(payload && { payload }) })
    expect([401, 403], `${method} ${url}`).toContain(answer.statusCode)
  }
  expect(await all()).toMatchObject([{ name: 'notes', agents: [] }])
})

test('what can’t be a skill is refused in words, and nothing is stored', async () => {
  const many = Array.from({ length: 64 }, (_, n) => [`f${n}`, 'x'] as [string, string])
  const cases: [string, object, number, RegExp][] = [
    ['notes', { files: skillFiles('notes', '', ...many) }, 422, /at most 64 files/],
    ['notes', { files: skillFiles('notes', '', ['a.md', 'x'.repeat(262_145)]) }, 422, /“a\.md”/],
    ['notes', { files: skillFiles('notes', '', ['../a', 'x']) }, 422, /path/],
    ['notes', { files: skillFiles('notes', '', ['a', 'a\0']) }, 422, /text only/],
    ['notes', { files: [{ path: 'SKILL.md', text: '# Notes' }] }, 422, /needs a name/],
    ['notes', { files: skillFiles('other') }, 422, /gives the name “other”/],
    ['Notes', { files: skillFiles('notes') }, 400, /./],
    ['notes', { files: [] }, 422, /SKILL\.md/],
    ['notes', { files: 'x' }, 400, /./],
    ['notes', { files: skillFiles('notes'), agents: ['lead'] }, 400, /./],
    ['notes', { files: skillFiles('notes', 'x'.repeat(1_600_000)) }, 413, /too large/],
  ]
  for (const [name, body, status, why] of cases) {
    const answer = await put(name, body)
    expect(answer.statusCode, answer.body.slice(0, 200)).toBe(status)
    expect(refusal(answer)[2]).toMatch(why)
  }
  expect(await all()).toEqual([])
  // A folder's name stands in for one that isn't given.
  const nameless = main('x').replace('name: "x"\n', '')
  expect((await put('notes', { files: [{ path: 'SKILL.md', text: nameless }] })).statusCode).toBe(
    200,
  )
})

test('1 MB of ordinary text fits into a request', async () => {
  const text = `${'word '.repeat(12)}\n`.repeat(4000)
  const files = skillFiles('notes', 'x', ['a', text], ['b', text], ['c', text], ['d', text])
  const answer = await put('notes', { files })
  expect(answer.statusCode, answer.body.slice(0, 200)).toBe(200)
})
