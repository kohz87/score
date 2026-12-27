import {
  AppAgentModelsSchema,
  AppAgentsActedSchema,
  AppAgentsSettingsSchema,
  type AgentProfile,
  type AppAgentsSettings,
} from '@score/contract'
import { afterEach, expect, test, vi } from 'vitest'
import { FakeProvider } from '../../src/runtimes/score/fake-provider.ts'
import { addAgent, rowsOf, type Joined } from '../score/join-helpers.ts'
import { devicesOf, linkPhone, withDoor } from './door-helpers.ts'
import { MadeUpPhone } from './made-up-phone.ts'

// Settings › Agents on a phone (decision 235): pausing needs only the link, undoing a stop and another model need the finger, and
// everything stands in the log with the phone's name.

afterEach(() => void vi.restoreAllMocks())

const settings = async (phone: MadeUpPhone): Promise<AppAgentsSettings> =>
  AppAgentsSettingsSchema.parse(await phone.good('GET', '/settings/agents'))
const agentOf = (all: AppAgentsSettings, id: string) => all.items.find((one) => one.id === id)!
const refusal = async (phone: MadeUpPhone, path: string, body: object) => {
  const { status, json } = await phone.ask('POST', path, body)
  return [status, json.error?.code]
}
async function world() {
  const { score } = await withDoor()
  await addAgent(score)
  return { score, phone: await linkPhone(score) }
}
const webStatus = async (score: Joined, id: string) =>
  (await score.api<{ items: { id: string; status: string }[] }>('GET', '/api/agents')).items.find((one) => one.id === id)?.status // prettier-ignore

test('one agent: Pause without the finger, Resume only with it, and only of what the phone saw', async () => {
  const { score, phone } = await world()
  expect(agentOf(await settings(phone), 'helper')).toMatchObject({ pausedAt: null, name: 'The helper' }) // prettier-ignore
  const root = '/settings/agents/helper'
  const { agents, left } = AppAgentsActedSchema.parse(await phone.good('POST', `${root}/pause`, { seen: null })) // prettier-ignore
  const seen = agentOf(agents, 'helper').pausedAt!
  expect(seen).toEqual(expect.any(String))
  expect(left).toEqual([])
  expect(await webStatus(score, 'helper')).toBe('paused')
  // Sent again after a lost answer: it is paused, so what this one saw is over. As it stands now, Pause can be pressed again.
  expect(await refusal(phone, `${root}/pause`, { seen: null })).toEqual([409, 'changed'])
  await phone.good('POST', `${root}/pause`, { seen })
  expect(agentOf(await settings(phone), 'helper').pausedAt).toBe(seen)

  const right = phone.yes({ act: 'resume', agentId: 'helper', seen })
  const wrong = [
    phone.yes({ act: 'resume', agentId: 'builder', seen }),
    phone.yes({ act: 'resume_all', seen }),
    phone.yes({ act: 'resume', agentId: 'helper', seen: '2026-01-01T00:00:00.000Z' }),
    'A'.repeat(96),
  ]
  for (const signature of wrong)
    expect(await refusal(phone, `${root}/resume`, { seen, signature })).toEqual([403, 'not_signed'])
  expect(await refusal(phone, `${root}/resume`, { seen })).toEqual([400, 'bad_request'])
  expect(await webStatus(score, 'helper')).toBe('paused')
  await phone.good('POST', `${root}/resume`, { seen, signature: right })
  expect(await webStatus(score, 'helper')).not.toBe('paused')
  // The same yes doesn't count for the next pause.
  await phone.good('POST', `${root}/pause`, { seen: null })
  expect(await refusal(phone, `${root}/resume`, { seen, signature: right })).toEqual([409, 'changed']) // prettier-ignore

  const { acts } = await devicesOf(score)
  expect(acts.map(({ act, agent, phone: who }) => [act, agent, who])).toEqual([
    ['pause', 'The helper', phone.name],
    ['resume', 'The helper', phone.name],
    ['pause', 'The helper', phone.name],
    ['pause', 'The helper', phone.name],
  ])
})

test('everyone: the same pause as on the page, and Resume leaves alone who was paused alone', async () => {
  const { score, phone } = await world()
  await phone.good('POST', '/settings/agents/helper/pause', { seen: null })
  const { agents } = AppAgentsActedSchema.parse(await phone.good('POST', '/settings/pause-all', { seen: null })) // prettier-ignore
  const seen = agents.everyonePausedAt!
  expect(await score.api('GET', '/api/now')).toMatchObject({ paused: true })
  expect(await refusal(phone, '/settings/pause-all', { seen: null })).toEqual([409, 'changed'])
  const one = phone.yes({ act: 'resume', agentId: 'helper', seen })
  expect(await refusal(phone, '/settings/resume-all', { seen, signature: one })).toEqual([403, 'not_signed']) // prettier-ignore
  const signature = phone.yes({ act: 'resume_all', seen })
  const after = AppAgentsActedSchema.parse(await phone.good('POST', '/settings/resume-all', { seen, signature })) // prettier-ignore
  expect(after.agents.everyonePausedAt).toBeNull()
  expect(agentOf(after.agents, 'helper').pausedAt).not.toBeNull()
  expect(await score.api('GET', '/api/now')).toMatchObject({ paused: false })
})

test('another model: only of Score’s own agents, only one that is offered, signed from this one to that one', async () => {
  const { score, phone } = await world()
  const root = '/settings/agents/helper'
  const list = AppAgentModelsSchema.parse(await phone.good('GET', `${root}/models`))
  const from = { providerId: 'helper-models', model: 'fake-large' }
  expect(list.now).toEqual(from)
  expect(list.items[0]).toMatchObject({ ...from, connection: 'Made-up models', price: 'known', fallback: false }) // prettier-ignore
  const seen = list.changedAt
  const send = (to: typeof from, more: object = {}) => ({
    ...{ from, seen, to },
    signature: phone.yes({ act: 'model', agentId: 'helper', from, seen, to }),
    ...more,
  })
  const small = { ...from, model: 'fake-small' }
  const profile = () => score.api<AgentProfile>('GET', '/api/agents/helper/profile')
  // None of the list, a connection that isn't there, and a yes for another one.
  expect((await phone.ask('POST', `${root}/model`, send({ ...from, model: 'typed-by-hand' }))).status).toBe(422) // prettier-ignore
  expect(await refusal(phone, `${root}/model`, send({ ...small, providerId: 'nobody' }))).toEqual([422, 'provider_missing']) // prettier-ignore
  expect(await refusal(phone, `${root}/model`, { ...send(from), to: small })).toEqual([403, 'not_signed']) // prettier-ignore
  // Nothing else of an agent can be sent along.
  for (const more of [
    { effort: 'high' },
    { sandbox: 'local' },
    { password: 'x' },
    { webSearch: true },
  ])
    expect(await refusal(phone, `${root}/model`, send(small, more))).toEqual([400, 'bad_request'])
  expect((await profile()).model).toEqual(from)

  await phone.good('POST', `${root}/model`, send(small))
  const { model, ...rest } = await profile()
  expect(model).toEqual(small)
  expect(rest).toMatchObject({ name: 'The helper', sandbox: 'docker', fallbacks: [] })
  expect(await refusal(phone, `${root}/model`, send(small))).toEqual([409, 'changed'])
  expect((await devicesOf(score)).acts[0]).toMatchObject({
    act: 'model',
    detail: 'from fake-large (helper-models) to fake-small (helper-models)',
  })
  // It is one of the two for when the first fails.
  await score.api('PATCH', '/api/agents/helper/profile', { fallbacks: [from] })
  const again = AppAgentModelsSchema.parse(await phone.good('GET', `${root}/models`))
  expect(again.items.find((one) => one.model === 'fake-large')?.fallback).toBe(true)
  const yes = { act: 'model' as const, agentId: 'helper', from: small, seen: again.changedAt, to: from } // prettier-ignore
  const { from: now, seen: at, to } = yes
  expect((await phone.ask('POST', `${root}/model`, { from: now, seen: at, to, signature: phone.yes(yes) })).status).toBe(422) // prettier-ignore
})

test('a connection without a key isn’t offered, and no address or key of any leaves', async () => {
  const { score, phone } = await world()
  await score.api('POST', '/api/model-providers', {
    ...{ id: 'far', kind: 'openai-compatible', label: 'Far away', local: false, pricing: 'none' },
    baseUrl: 'https://models.example.org/secret-path/v1',
  })
  const { json, bytes } = await phone.ask('GET', '/settings/agents/helper/models')
  const list = AppAgentModelsSchema.parse(json)
  expect(list.items.some((one) => one.providerId === 'far')).toBe(false)
  expect(list.unread).toEqual([])
  expect(bytes.toString()).not.toMatch(/example\.org|secret-path|127\.0\.0\.1|baseUrl|key/i)
  const from = list.now
  const to = { providerId: 'far', model: 'any' }
  const signature = phone.yes({ act: 'model', agentId: 'helper', seen: list.changedAt, from, to })
  expect(await refusal(phone, '/settings/agents/helper/model', { from, to, seen: list.changedAt, signature })).toEqual([422, 'provider_missing']) // prettier-ignore
})

test('a coding agent has its row and no model to change, and one that isn’t there is not found', async () => {
  const { score, phone } = await world()
  score.server.db.sqlite.exec(
    `INSERT INTO coding_agents (id, name, runtime, workspace, permission, color, shape, created_at)
     VALUES ('coder', 'Coder', 'codex', '/tmp', 'read-only', '#4F6BED', 'hexagon', '2026-03-01T00:00:00.000Z')`,
  )
  const all = await settings(phone)
  const coding = ['coder']
  for (const id of coding) {
    expect(agentOf(all, id)).toMatchObject({
      model: null,
      changedAt: null,
      runsOn: 'Codex, its own model',
    })
    expect((await phone.ask('GET', `/settings/agents/${id}/models`)).status).toBe(409)
  }
  expect(await refusal(phone, '/settings/agents/nobody/pause', { seen: null })).toEqual([404, 'not_found']) // prettier-ignore
})

test('a phone without the second key can only pause', async () => {
  const { score, phone } = await world()
  score.server.db.sqlite.exec('PRAGMA ignore_check_constraints = 1; DROP TRIGGER phones_as_linked; UPDATE phones SET approval_key = NULL') // prettier-ignore
  await phone.good('POST', '/settings/pause-all', { seen: null })
  const seen = (await settings(phone)).everyonePausedAt!
  const signature = phone.yes({ act: 'resume_all', seen })
  expect(await refusal(phone, '/settings/resume-all', { seen, signature })).toEqual([403, 'not_signed']) // prettier-ignore
})

test('other phones hear of a pause of everyone, and what a phone did stays when it is removed', async () => {
  const { score, phone } = await world()
  const { db } = score.server
  const before = Number(rowsOf(score, 'SELECT max(seq) AS n FROM events')[0]!['n'])
  await phone.good('POST', '/settings/pause-all', { seen: null })
  expect(rowsOf(score, `SELECT type FROM events WHERE seq > ${before}`).map(({ type }) => type)).toContain('home.changed') // prettier-ignore
  await score.api('DELETE', `/api/settings/devices/phones/${phone.id}`)
  const { phones, acts } = await devicesOf(score)
  expect([phones, acts.map(({ act }) => act)]).toEqual([[], ['pause_all']])
  expect(() => db.sqlite.exec("UPDATE phone_acts SET phone_name = 'Somebody'")).toThrow(
    /stays as it was/,
  )
  await expect(phone.ask('GET', '/settings/agents')).rejects.toThrow()
})

test('NEW A7-14: a connection that says nothing holds up nobody: the others’ models come in time, and it is named', async () => {
  const { score, phone } = await world()
  await score.api('POST', '/api/model-providers', {
    ...{ id: 'mute', kind: 'openai-compatible', label: 'The mute one', local: true },
    ...{ pricing: 'none', baseUrl: 'http://127.0.0.1:9/v1' },
  })
  // The agent's own connection is asked first. The others don't even hear that nobody waits any more.
  vi.spyOn(FakeProvider.prototype, 'listModels')
    .mockResolvedValueOnce([{ model: 'fake-large', label: 'Fake large', contextTokens: null }])
    .mockReturnValue(new Promise(() => {}))
  const from = performance.now()
  const list = AppAgentModelsSchema.parse(await phone.good('GET', '/settings/agents/helper/models'))
  // At home a phone waits for 8 seconds.
  expect(performance.now() - from).toBeLessThan(5500)
  expect(list.items.some(({ model }) => model === 'fake-large')).toBe(true)
  expect(list.items.every(({ providerId }) => providerId === 'helper-models')).toBe(true)
  expect(list.unread).toContain('The mute one')
}, 15_000)
