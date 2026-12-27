import {
  APP_ROOT,
  AppHomeSchema,
  AppMessagesSchema,
  type AgentSummary,
  type BotScreenStatus,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import fc from 'fast-check'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, expect, test } from 'vitest'
import { recordFrame } from '../../src/domain/watch-store.ts'
import { homeScreen } from '../../src/phone/api/screens.ts'
import { FORM, handBack, SHOP, take } from '../score/r6-helpers.ts'
import { addAgent, PASSWORD, until } from '../score/join-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'
import { atWork, screen, screens, screenWorld } from './screen-helpers.ts'
import { endStreams, listen } from './stream-helpers.ts'

// The screens of the agents on a linked phone (decision 237), through the real door, gate, lease and viewer over a made-up browser.

afterEach(endStreams)

const PICTURE = '/screens/writer/picture'
/** Not faster than Score lets a phone ask. */
async function picture(phone: MadeUpPhone, query = 'size=small') {
  for (;;) {
    const answer = await phone.ask('GET', `${PICTURE}?${query}`)
    if (answer.status !== 429) return answer
    await wait(100)
  }
}
const sizeOf = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)]

test('only agents with a screen are there: not in use, then live with its work, its steps and its picture', async () => {
  const { score, chat, phone } = await screenWorld()
  await addAgent(score)
  const before = await screens(phone)
  expect(before.live.map(({ agentId }) => agentId)).not.toContain('writer')
  expect(before.rest.find(({ agentId }) => agentId === 'writer')).toEqual({
    ...{ agentId: 'writer', state: 'off', what: null, step: null },
    ...{ lastUsed: null, stopped: false, why: null },
  })
  expect([...before.live, ...before.rest].map(({ agentId }) => agentId)).not.toContain('helper')
  expect((await phone.ask('GET', '/screens/helper')).status).toBe(404)
  expect((await phone.ask('GET', '/screens/nobody')).status).toBe(404)
  const none = await picture(phone)
  expect([none.status, none.json.error.code, none.json.state]).toEqual([409, 'not_shown', 'off'])

  const stream = await listen(phone)
  const run = await atWork(score, chat)
  const { live } = await screens(phone)
  expect(live.find(({ agentId }) => agentId === 'writer')).toMatchObject({ state: 'live', step: 'Read the page', stopped: false, why: null, lastUsed: expect.any(String) }) // prettier-ignore
  const one = await screen(phone)
  expect(one).toMatchObject({ run, width: 800, height: 600, taskId: null, stop: { next: null }, chat: { chatId: chat.roomId } }) // prettier-ignore
  expect(one.title).toMatch(/^Go on\./)
  expect(one.steps.map(({ words, kind }) => [words, kind])).toEqual([
    ['Opened form.example', 'browser'],
    ['Read the page', 'browser'],
  ])
  expect(stream.frames.filter(({ data }) => data.what === 'screen')).toEqual([
    expect.objectContaining({ event: 'changed', data: { what: 'screen', id: 'writer' } }),
  ])

  const small = await picture(phone)
  const full = await picture(phone, 'size=full')
  expect([sizeOf(small.bytes), sizeOf(full.bytes)]).toEqual([[400, 300], [800, 600]]) // prettier-ignore
  expect(small.headers).toMatchObject({ 'content-type': 'image/png', 'cache-control': 'no-store' })
  const seq = JSON.parse(String(small.headers['etag'])) as string
  expect(Number(seq)).toBeGreaterThanOrEqual(one.seq!)
  const same = await picture(phone, `size=small&after=${seq}`)
  expect([same.status, same.bytes.length, same.headers['etag']]).toEqual([204, 0, `"${seq}"`])
  // Another number than the one that is there: the picture comes.
  expect((await picture(phone, 'size=small&after=1')).status).toBe(200)

  await phone.good('POST', '/screens/writer/stop', { key: randomUUID(), run })
  // Said when it began and when it ended, and with none of its steps.
  await until(() => stream.frames.filter(({ data }) => data.what === 'screen').length === 2)
  expect((await phone.good('GET', '/home')).screen?.agentId).not.toBe('writer')
}, 60_000)

test('Home and the chat lead to it while it is live', async () => {
  const { score, chat, phone } = await screenWorld()
  await atWork(score, chat)
  const home = AppHomeSchema.parse(await phone.good('GET', '/home'))
  // Fake mode's own team has desktops too.
  expect(home.screen).toMatchObject({ agentId: 'writer', what: 'Read the page' })
  const { items } = AppMessagesSchema.parse(await phone.good('GET', `/chats/${chat.roomId}/messages`)) // prettier-ignore
  expect(items.filter(({ screen: whose }) => whose).map(({ writing, screen: whose }) => [writing, whose])).toEqual([[true, 'writer']]) // prettier-ignore
}, 60_000)

test('while a person has control there is no picture and no step, in any order of taking over, giving back and asking', async () => {
  const { score, chat, phone } = await screenWorld()
  const run = await atWork(score, chat)
  const base = '/api/agents/writer/bot-screen'
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom('take', 'back', 'one', 'list', 'picture', 'home'), { maxLength: 8 }),
      async (acts) => {
        let taken: Awaited<ReturnType<typeof take>> | null = null
        const look = {
          async one() {
            const one = await screen(phone)
            expect(one.run).toBe(taken ? null : run)
            if (taken)
              expect(one).toEqual({ ...one, state: 'person', what: null, step: null, title: null, seq: null, width: null, height: null, steps: [], chat: null, taskId: null, stop: null, why: 'Somebody works on this screen.' }) // prettier-ignore
            else expect(one.steps).toHaveLength(2)
          },
          async list() {
            const row = (await screens(phone)).live.find(({ agentId }) => agentId === 'writer')
            expect([row?.state, row?.step]).toEqual(taken ? ['person', null] : ['live', 'Read the page']) // prettier-ignore
          },
          async picture() {
            const { status, json } = await picture(phone)
            expect([status, json?.state]).toEqual(taken ? [409, 'person'] : [200, undefined])
          },
          async home() {
            const { screen: card } = await phone.good('GET', '/home')
            expect(card?.agentId === 'writer').toBe(!taken)
          },
        }
        for (const act of [...acts, 'picture', 'one'] as const) {
          if (act === 'take') taken ??= await take(score, base)
          else if (act === 'back') {
            if (taken) await handBack(score, base, taken)
            taken = null
          } else await look[act]()
        }
        if (taken) await handBack(score, base, taken)
      },
    ),
    { numRuns: 12 },
  )
}, 120_000)

test('the shared browser shows its steps and never a picture', async () => {
  const { score, chat, phone } = await screenWorld()
  await score.api('PUT', '/api/settings/shared-browser', { on: true, password: PASSWORD })
  await atWork(score, chat, `shared ${FORM}; read; shared ${SHOP}`)
  const why = 'Works in the shared browser. Watch it on the web.'
  expect(await screen(phone)).toMatchObject({ state: 'web', why, step: 'Read the page', seq: null, width: null }) // prettier-ignore
  expect((await screens(phone)).live.find(({ agentId }) => agentId === 'writer')).toMatchObject({ state: 'web', why }) // prettier-ignore
  const { status, json } = await picture(phone)
  expect([status, json.state]).toEqual([409, 'web'])
  expect((await phone.good('GET', '/home')).screen?.agentId).not.toBe('writer')
  const { items } = AppMessagesSchema.parse(await phone.good('GET', `/chats/${chat.roomId}/messages`)) // prettier-ignore
  expect(items.filter(({ screen: whose }) => whose)).toEqual([])
  // Not by its own name either.
  for (const path of ['/screens/shared', '/screens/shared/picture?size=small'])
    expect((await phone.ask('GET', path)).status).toBe(404)
}, 60_000)

test('no field outside the shape leaves, whatever a step holds', async () => {
  const { score, chat, phone } = await screenWorld()
  const runId = await atWork(score, chat)
  const mark = 'hidden-thing'
  const Word = fc.string({ maxLength: 12 }).map((text) => `${text}${mark}`)
  const Step = fc.oneof(
    fc.record({ surface: fc.constant('terminal' as const), payload: fc.record({ cwd: Word, command: Word, output: Word, status: fc.constant('ok' as const) }) }), // prettier-ignore
    fc.record({ surface: fc.constant('editor' as const), payload: fc.record({ path: Word, language: Word, diff: Word }) }), // prettier-ignore
    fc.record({ surface: fc.constant('browser' as const), payload: fc.record({ url: Word.map((word) => `https://a.example/${encodeURIComponent(word)}`), title: Word, imageUrl: fc.constant(null) }) }), // prettier-ignore
  )
  await fc.assert(
    fc.asyncProperty(fc.array(Step, { minLength: 1, maxLength: 40 }), async (steps) => {
      score.server.db.tx((sqlite) => {
        for (const step of steps)
          recordFrame(sqlite, {
            ...{ agentId: 'writer', runId, at: new Date().toISOString(), callKey: null, ...step },
            caption: step.surface === 'browser' ? `Opened a.example/find?word=${mark}#${mark}` : 'A step', // prettier-ignore
          } as never)
      })
      // Its shape is strict: a field more is an error.
      const said = JSON.stringify([await screen(phone), await screens(phone)])
      expect(said).not.toContain(mark)
      expect((await screen(phone)).steps.length).toBeLessThanOrEqual(30)
    }),
    { numRuns: 15 },
  )
}, 60_000)

test('a phone may look and stop, and nothing else: no way to take over, to type, to turn on, and not more than it needs', async () => {
  const { score, chat, phone } = await screenWorld()
  await atWork(score, chat)
  const own = ['take-over', 'input', 'heartbeat', 'hand-back', 'turn-on', 'try-again', 'open', '']
  for (const word of own)
    for (const path of [
      `/screens/writer/${word}`,
      `/agents/writer/bot-screen/${word}`,
      `/shared-browser/${word}`,
    ])
      // prettier-ignore
      for (const method of ['POST', 'PUT', 'PATCH'])
        expect((await phone.ask(method, path, {})).status, `${method} ${path}`).toBe(404)
  for (const query of ['', 'size=large', 'size=small&viewer=me', 'size=small&after=-1'])
    expect((await picture(phone, query)).status, query).toBe(400)
  await wait(1100)
  // Three in a second. Another phone isn't held up by this one.
  const many = await Promise.all(Array.from({ length: 6 }, () => phone.ask('GET', `${PICTURE}?size=small`))) // prettier-ignore
  const codes = many.map(({ status }) => status)
  expect(codes.filter((code) => code === 200).length).toBeLessThanOrEqual(3)
  expect(codes.filter((code) => code === 200).length).toBeGreaterThan(0)
  expect(many.find(({ status }) => status === 429)?.json.error.code).toBe('busy')
  await wait(1100)
  expect((await phone.ask('GET', `${PICTURE}?size=small`)).status).toBe(200)

  // The picture is in no file of Score's and in no line of its log.
  const { bytes } = await picture(phone)
  const middle = bytes.subarray(60, 100)
  const files = readdirSync(score.home, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()) // prettier-ignore
  for (const { parentPath, name } of files) {
    const path = join(parentPath, name)
    if (existsSync(path)) expect(readFileSync(path).includes(middle), path).toBe(false)
  }
  expect(score.log.join('\n')).not.toContain(middle.toString('base64').slice(4, 40))
  expect(score.log.join('\n')).not.toContain(`${APP_ROOT}/screens`)

  await score.api('DELETE', `/api/settings/devices/phones/${phone.id}`)
  await expect(phone.ask('GET', `${PICTURE}?size=small`)).rejects.toThrow()
}, 60_000)

test('a screen that doesn’t answer is that screen’s trouble alone, and Home never waits for it', async () => {
  const { score, chat, phone } = await screenWorld()
  await atWork(score, chat)
  const { items } = await score.api<{ items: AgentSummary[] }>('GET', '/api/agents')
  const home = (status: (id: string) => Promise<BotScreenStatus>) =>
    homeScreen({
      ...{ db: score.server.db, clock: Date.now },
      agents: async () => items,
      screens: {
        ...{ has: () => true, status, held: async () => false, sharedHeld: async () => false },
        frame: () => Promise.reject(new Error('Not asked')),
      },
    })
  const running = { state: 'running' as const, width: 800, height: 600, frameSeq: 1 }
  const card = { agentId: 'writer', what: 'Read the page', more: expect.any(Number) as number }
  expect(await home(async () => running)).toEqual(card)
  const silent = (id: string) =>
    id === 'writer' ? Promise.resolve(running) : Promise.reject(new Error('No'))
  expect(await home(silent)).toEqual({ ...card, more: 0 })
  const from = performance.now()
  expect(await home(() => new Promise(() => undefined))).toBeNull()
  expect(performance.now() - from).toBeLessThan(3000)
  phone.leave()
}, 60_000)
