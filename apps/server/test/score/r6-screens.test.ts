import {
  ScreensStatusSchema,
  SharedBrowserStepsSchema,
  type BotScreenStatus,
  type ChatWork,
} from '@score/contract'
import { expect, test } from 'vitest'
import { DESKS_MAX } from '../../src/desks/desks.ts'
import { SAME_PICTURE_MS } from '../../src/desks/page-shown.ts'
import { rows } from './engine-helpers.ts'
import { MODEL, PASSWORD, settled, start } from './join-helpers.ts'
import {
  browse,
  FORM,
  handBack,
  screened,
  SHOP,
  take,
  through,
  withPassword,
} from './r6-helpers.ts'

// RT.R6-9: what the pages about screens are told, from whole turns on a whole server in fake mode.

const OWN = '/api/agents/writer/bot-screen'
const SHARED = '/api/shared-browser'

test('steps in plain words, whose turn it is, the address, and what each screen reached', async () => {
  const joined = await start()
  await withPassword(joined)
  const chat = await screened(joined)
  const screens = async () =>
    ScreensStatusSchema.parse(await joined.api('GET', '/api/settings/screens'))
  expect(await screens()).toEqual({ on: 0, max: DESKS_MAX, reached: [] })
  await joined.api('PUT', '/api/settings/shared-browser', { on: true, password: PASSWORD })

  const go = async (steps: string) => {
    const run = await browse(joined, chat, steps)
    await through(joined, run)
    await settled(joined, run)
  }
  await go(`open ${FORM}; read; type Message=My secret words; click Send`)
  const { frames: items } = await joined.api<{ frames: { surface: string; caption: string }[] }>(
    ...(['GET', '/api/agents/writer/watch'] as const),
  )
  const captions = items.filter(({ surface }) => surface === 'browser').map((one) => one.caption)
  expect(captions).toEqual([
    'Opened form.example',
    'Read the page',
    'Typed into the field “Message”',
    'Clicked the button “Send”',
  ])
  // None of these is the shared browser's.
  const steps = async () =>
    SharedBrowserStepsSchema.parse(await joined.api('GET', `${SHARED}/steps`)).items
  expect(await steps()).toEqual([])
  expect(JSON.stringify(items)).not.toContain('My secret words')

  await go(`shared ${SHOP}; read`)
  const shared = await steps()
  expect(shared.map(({ caption }) => caption)).toEqual(['Opened shop.example', 'Read the page'])
  expect(shared.every(({ agentId }) => agentId === 'writer')).toBe(true)

  const told = await screens()
  expect(told.reached.map(({ agentId, name }) => [agentId, name])).toEqual([
    ['writer', expect.any(String)],
    [null, 'Shared browser'],
  ])
  expect(told.reached.map(({ hosts }) => hosts.map(({ host }) => host))).toEqual([
    ['form.example'],
    ['shop.example'],
  ])

  // The address of the page, but not while a person drives.
  await expect
    .poll(async () => (await joined.api<BotScreenStatus>('GET', OWN)).address, {
      timeout: SAME_PICTURE_MS * 3,
    })
    .toMatch(/^https:\/\/form\.example\//)
  const taken = await take(joined, OWN)
  expect(await joined.api('GET', OWN)).not.toHaveProperty('address')
  await handBack(joined, OWN, taken)

  // Forgotten with the browser, and with the agent.
  await joined.request('POST', `${SHARED}/forget`, { password: PASSWORD })
  expect((await screens()).reached.map(({ agentId }) => agentId)).toEqual(['writer'])
  await joined.request('DELETE', '/api/score-agents/writer')
  await expect.poll(async () => (await screens()).reached).toEqual([])
}, 60_000)

test('a step that took a picture has it in the chat, and no other step has', async () => {
  const joined = await start()
  await withPassword(joined)
  const chat = await screened(joined)
  const price = { model: MODEL, inputUsd: 1, outputUsd: 10, cacheReadUsd: null, cacheWriteUsd: null } // prettier-ignore
  await joined.api('PUT', '/api/model-providers/writer-models/prices', { ...price, pictures: true })
  const run = await browse(joined, chat, `open ${FORM}; look`)
  await through(joined, run)
  const { id: mediaId } = rows(joined.server.db, 'SELECT id FROM media')[0] as { id: string }
  const messages = rows(joined.server.db, 'SELECT parts FROM messages').flatMap(
    ({ parts }) => JSON.parse(String(parts)) as { kind: string; args?: string; image?: string }[],
  )
  const steps = messages.filter(({ kind }) => kind === 'tool')
  expect(steps.map(({ image }) => image)).toEqual([undefined, mediaId])
  const picture = await joined.request('GET', `/api/media/${mediaId}`)
  expect([picture.statusCode, picture.headers['content-type']]).toEqual([200, 'image/png'])
}, 60_000)

test('“Try again” is for an agent with a screen only, and nothing of it is answered without pairing', async () => {
  const joined = await start()
  await screened(joined)
  const again = (id: string) => `/api/agents/${id}/bot-screen/try-again`
  expect((await joined.request('POST', again('writer'), {})).statusCode).toBe(204)
  for (const id of ['shared', 'lead', 'nobody'])
    expect((await joined.request('POST', again(id), {})).statusCode, id).toBe(404)
  await joined.api('PATCH', '/api/agents/writer/profile', { screen: false })
  expect((await joined.request('POST', again('writer'), {})).statusCode).toBe(404)
  const headers = { 'x-score-client': 'web' }
  for (const [method, url] of [
    ['GET', '/api/settings/screens'],
    ['GET', `${SHARED}/steps`],
    ['POST', again('writer')],
  ] as const)
    expect((await joined.server.app.inject({ method, url, headers })).statusCode, url).toBe(401)
})

test('a page is told which of the two an agent has, and that one at work can be watched (decision 263)', async () => {
  const joined = await start()
  await withPassword(joined)
  const chat = await screened(joined)
  const own = async () => (await joined.api<BotScreenStatus>('GET', OWN)).kind
  const atWork = async () => {
    const query = `roomId=${chat.roomId}&jobId=${chat.id}`
    const { work } = await joined.api<{ work: ChatWork }>('GET', `/api/work-status?${query}`)
    return work.agents.map(({ state, screen }) => [state, screen])
  }
  expect(await own()).toBe('browser')
  await through(joined, await browse(joined, chat, `open ${FORM}; read`))
  // On still, but nobody is at work.
  expect((await atWork()).filter(([, screen]) => screen !== undefined)).toEqual([])
  const run = await browse(joined, chat, `open ${SHOP}; read`)
  await expect.poll(atWork, { timeout: 10_000 }).toContainEqual(['asks', 'browser'])
  await through(joined, run)
  await joined.api('PATCH', '/api/agents/writer/profile', { desktop: true })
  expect(await own()).toBe('desktop')
  await joined.api('PATCH', '/api/agents/writer/profile', { desktop: false })
  expect(await own()).toBeUndefined()
}, 60_000)
