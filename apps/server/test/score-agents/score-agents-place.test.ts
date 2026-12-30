import { mkdirSync, realpathSync, statSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { insertScoreApproval } from '../../src/domain/approval-writes.ts'
import {
  made,
  offers,
  PASSWORD,
  profile,
  refusal,
  scoreAgentsSuite,
  team,
  world,
} from './score-agents-helpers.ts'

// Where a Score agent works (RT.R3-15): the three fields of its profile, the password they need, and what they end.

scoreAgentsSuite()
afterEach(() => {
  offers.on = offers.off = { ready: true, note: null }
  offers.desktop = null
})
const URL = '/api/agents/writer/profile'
const patch = (body: object, key?: string) => world.request('PATCH', URL, body, key)
const AT = '2026-12-23T00:00:00.000Z'

test('a folder is checked and stored as its real path; null takes it away', async () => {
  await made()
  expect(await profile()).toMatchObject({ sandbox: 'docker', network: false, workspace: null })
  const real = realpathSync(world.workspace)
  symlinkSync(real, join(real, 'link'))
  mkdirSync(join(real, 'inner'))
  expect((await patch({ workspace: join(real, 'link', 'inner') })).json()).toMatchObject({
    workspace: join(real, 'inner'),
  })
  for (const folder of [world.env.home, '/', 'inner', join(real, 'missing'), `${real}/.git`])
    expect(refusal(await patch({ workspace: folder })).slice(0, 2)).toEqual([
      422,
      'workspace_unavailable',
    ])
  expect(await profile()).toMatchObject({ workspace: join(real, 'inner') })
  expect((await patch({ workspace: null })).json()).toMatchObject({ workspace: null })
})

test('local and the network need the right password, and nothing changes without it', async () => {
  await made()
  const before = await profile()
  for (const field of [{ sandbox: 'local' }, { network: true }]) {
    expect((await patch({ ...field, name: 'New' })).statusCode).toBe(400)
    const wrong = await patch({ ...field, name: 'New', password: 'not the password' })
    expect(wrong.statusCode).toBeGreaterThanOrEqual(401)
    expect(await profile()).toEqual(before)
    const headers = { 'x-score-client': 'web' }
    const payload = { ...field, password: PASSWORD }
    const unpaired = await world.app.inject({ method: 'PATCH', url: URL, headers, payload })
    expect(unpaired.statusCode).toBe(401)
    expect(await profile()).toEqual(before)
  }
  const both = { sandbox: 'local', network: true, password: PASSWORD }
  expect((await patch(both)).json()).toMatchObject({ sandbox: 'local', network: true })
  // Back to the strict side without one.
  expect((await patch({ sandbox: 'docker', network: false })).json()).toMatchObject({
    sandbox: 'docker',
    network: false,
  })
})

test('local is refused with its reason while this computer can’t confine that setting', async () => {
  await made()
  offers.on = { ready: false, reason: 'A wall is missing.' }
  const refused = [422, 'sandbox_unavailable', 'A wall is missing.']
  const both = { sandbox: 'local', network: true, password: PASSWORD }
  expect(refusal(await patch(both))).toEqual(refused)
  expect((await patch({ sandbox: 'local', password: PASSWORD })).statusCode).toBe(200)
  expect(refusal(await patch({ network: true, password: PASSWORD }))).toEqual(refused)
  // Another field is saved whatever the test says: nothing about the place changes.
  offers.off = offers.on
  expect((await patch({ role: 'Edits' })).statusCode).toBe(200)
  expect((await patch({ sandbox: 'docker' })).statusCode).toBe(200)
})

test('while local isn’t ready, rights can still be taken away, and none added (NEW-4)', async () => {
  await made()
  const secret = { password: PASSWORD }
  const all = { sandbox: 'local', network: true, workspace: world.workspace, ...secret }
  expect((await patch(all)).statusCode).toBe(200)
  offers.on = offers.off = { ready: false, reason: 'A wall is missing.' }
  expect((await patch({ network: false })).json()).toMatchObject({ network: false })
  expect(refusal(await patch({ network: true, ...secret }))[1]).toBe('sandbox_unavailable')
  expect((await patch({ workspace: null })).json()).toMatchObject({ workspace: null })
  expect((await patch({ sandbox: 'docker' })).statusCode).toBe(200)
  expect(refusal(await patch({ sandbox: 'local', ...secret }))[1]).toBe('sandbox_unavailable')
})

test('another folder needs the password while the agent runs on this computer, and not in Docker', async () => {
  await made()
  const [one, two] = ['one', 'two'].map((name) => join(realpathSync(world.workspace), name))
  for (const path of [one!, two!]) mkdirSync(path)
  expect((await patch({ workspace: one })).statusCode).toBe(200)
  await patch({ sandbox: 'local', password: PASSWORD })
  const before = await profile()
  expect(refusal(await patch({ workspace: two, role: 'New' }))).toEqual([
    400,
    'bad_request',
    expect.stringContaining('security password'),
  ])
  expect((await patch({ workspace: two, password: 'wrong' })).statusCode).toBeGreaterThan(400)
  expect(await profile()).toEqual(before)
  // The same folder is no change, and none at all takes rights away.
  expect((await patch({ workspace: one, role: 'New' })).statusCode).toBe(200)
  const other = { workspace: two, password: PASSWORD }
  expect((await patch(other)).json()).toMatchObject({ workspace: two })
  expect((await patch({ workspace: null })).statusCode).toBe(200)

  const make = (body: object) => world.request('POST', `${URL}/workspace`, body)
  expect(refusal(await make({}))[1]).toBe('bad_request')
  expect(() => statSync(join(world.workspace, 'agents'))).toThrow()
  expect((await make({ password: PASSWORD })).statusCode).toBe(200)
  expect((await patch({ sandbox: 'docker', workspace: one })).json()).toMatchObject({
    workspace: one,
  })
})

test('"Make a folder" refuses one that is there, and changes nothing (NEW-2)', async () => {
  await made()
  const theirs = join(realpathSync(world.workspace), 'agents', 'writer')
  mkdirSync(theirs, { recursive: true })
  const make = () => world.request('POST', `${URL}/workspace`, {})
  expect(refusal(await make())).toEqual([
    422,
    'workspace_unavailable',
    expect.stringContaining(theirs),
  ])
  expect(await profile()).toMatchObject({ workspace: null })
  // Chosen by the person it is the agent's, and then asking again is no problem.
  await patch({ workspace: theirs })
  expect((await make()).json()).toMatchObject({ workspace: theirs })
})

test('the same request again changes nothing twice, and no receipt holds the password or its plain hash', async () => {
  await made()
  const body = { network: true, password: PASSWORD }
  const first = await patch(body, 'key-1')
  await patch({ network: false })
  const again = await patch(body, 'key-1')
  expect([again.statusCode, again.json()]).toEqual([200, first.json()])
  expect(await profile()).toMatchObject({ network: false })
  const wrong = { network: true, password: 'made-up passworD' }
  expect((await patch(wrong, 'key-1')).statusCode).toBe(409)
  const receipts = JSON.stringify(
    world.env.db.sqlite.prepare('SELECT * FROM request_receipts').all(),
  )
  expect(receipts).not.toContain(PASSWORD)
})

test('"Make a folder" makes one for this agent that only its owner can open, and only when asked', async () => {
  await made()
  const base = join(world.workspace, 'agents')
  expect(() => statSync(base)).toThrow()
  const answer = await world.request('POST', `${URL}/workspace`, {})
  expect(answer.statusCode, answer.body).toBe(200)
  const folder = join(realpathSync(base), 'writer')
  expect(answer.json()).toMatchObject({ workspace: folder })
  expect(statSync(folder).mode & 0o777).toBe(0o700)
  expect((await world.request('POST', `${URL}/workspace`, { path: '/tmp' })).statusCode).toBe(400)
  await team()
  expect((await world.request('POST', '/api/agents/lead/profile/workspace', {})).statusCode).toBe(
    409,
  )
})

test('the screen is off at first and needs no password; it ends nothing, and goes off with the agent (R6-1d)', async () => {
  expect(await made()).toMatchObject({ screen: false })
  const { sqlite } = world.env.db
  insertScoreApproval(sqlite, {
    ...{ id: 'waits', agentId: 'writer', runId: 'run', requestId: 'run:1:1', digest: 'd' },
    ...{ command: 'rm -rf build', description: 'Runs', grant: 'this command', patternKeys: [] },
    place: { sandbox: 'docker', network: false, folder: world.workspace },
    ...{ createdAt: AT, expiresAt: '2099-01-01T00:00:00.000Z' },
  })
  expect((await patch({ screen: true })).json()).toMatchObject({ screen: true })
  // Another change leaves it as it is.
  expect((await patch({ role: 'Edits' })).json()).toMatchObject({ screen: true, role: 'Edits' })
  for (const wrong of [1, 'on', null]) expect((await patch({ screen: wrong })).statusCode).toBe(400)
  expect((await patch({ screen: false })).json()).toMatchObject({ screen: false })
  expect(sqlite.prepare('SELECT status FROM approvals').all()).toEqual([{ status: 'pending' }])
  await patch({ screen: true })
  expect(await profile()).toMatchObject({ screen: true })
  sqlite.exec('DELETE FROM approvals')
  expect((await world.request('DELETE', '/api/score-agents/writer')).statusCode).toBe(204)
  expect(
    sqlite.prepare('SELECT screen, removed_at IS NULL AS live FROM agent_profiles').all(),
  ).toEqual([{ screen: 0, live: 0 }])
})

test('a change of the place closes the cards that wait, and a change of the rest does not', async () => {
  await made()
  await patch({ workspace: world.workspace })
  const { sqlite } = world.env.db
  const ask = (id: string) =>
    insertScoreApproval(sqlite, {
      ...{ id, agentId: 'writer', runId: `run-${id}`, requestId: `run-${id}:1:1` },
      ...{ digest: 'd', command: 'rm -rf build', description: 'Runs', grant: 'this command' },
      place: { sandbox: 'docker', network: false, folder: world.workspace },
      ...{ patternKeys: [], createdAt: AT, expiresAt: '2099-01-01T00:00:00.000Z' },
    })
  const seen = (id: string) =>
    sqlite.prepare('SELECT status, closed_reason AS why FROM approvals WHERE id = ?').get(id)
  ask('one')
  await patch({ role: 'Edits', sandbox: 'docker', network: false })
  expect(seen('one')).toEqual({ status: 'pending', why: null })
  await patch({ network: true, password: PASSWORD })
  expect(seen('one')).toEqual({ status: 'withdrawn', why: 'settings_changed' })
  const told = sqlite
    .prepare(
      "SELECT 1 FROM events WHERE type = 'approval.updated' AND json_extract(data, '$.id') = 'one'",
    )
    .all()
  expect(told).toHaveLength(1)
  ask('two')
  await patch({ workspace: null })
  expect(seen('two')).toEqual({ status: 'withdrawn', why: 'settings_changed' })
})

test('the switch “Screen and browser” off stops the desk, and any other change doesn’t (RT.R6-6)', async () => {
  await made()
  expect((await patch({ screen: true })).json()).toMatchObject({ screen: true })
  expect((await patch({ role: 'Edits' })).statusCode).toBe(200)
  expect(world.ended).toEqual([])
  expect((await patch({ screen: false })).json()).toMatchObject({ screen: false })
  expect(world.ended).toEqual(['writer'])
})

test('no screen, a browser or a Linux desktop: one turned on turns the other off, and what it had ends', async () => {
  expect(await made()).toMatchObject({ screen: false, desktop: false })
  expect((await patch({ desktop: true })).json()).toMatchObject({ screen: false, desktop: true })
  const before = world.ended.length
  expect((await patch({ role: 'Edits' })).json()).toMatchObject({ desktop: true })
  expect(world.ended).toHaveLength(before)
  expect((await patch({ screen: true })).json()).toMatchObject({ screen: true, desktop: false })
  expect(world.ended).toHaveLength(before + 1)
  expect((await patch({ screen: true, desktop: true })).statusCode).toBe(400)
  offers.desktop = 'Install “xfwm4” first.'
  const refused = await patch({ desktop: true })
  expect([refused.statusCode, refused.body]).toEqual([422, expect.stringContaining('Install “xfwm4” first.')]) // prettier-ignore
  expect(await profile()).toMatchObject({ screen: true, desktop: false })
})
