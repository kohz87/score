import { expect, expectTypeOf, test } from 'vitest'
import type { AppQuestion } from '../../src/apps/ask.ts'
import { settle, settleOpen } from '../../src/apps/ask-limit.ts'
import { setTeamPaused } from '../../src/domain/team-pause.ts'
import { todayKey } from '../../src/domain/reports-time.ts'
import { ModelError, TurnError, type ModelProvider } from '../../src/runtimes/score/types.ts'
import { ADDRESS, askDesk, HANGS, MODEL, says, settled, usage } from './ask-helpers.ts'
import { DAY } from './helpers.ts'

const refused = (reason: string) => ({ status: 'refused', reason })
const OFF = refused('This app may not ask a model. Turn it on in the app’s settings.')
const SILENT = refused('The model didn’t answer.')

test('an app asks its maker’s model once it is turned on, and what the question used is stored', async () => {
  const server = askDesk([says('Seven.')])
  const { id } = await server.apps.create(server.put('costs.html', '<p>Costs</p>'))
  expect(await server.ask(id)).toEqual(OFF)
  expect(server.rows()).toEqual([])
  // The model is stored with the yes: another one of the maker's later doesn't get the app's texts.
  expect(await server.apps.change(id, { asksModel: true })).toMatchObject({ model: MODEL })
  server.db.sqlite.exec(`UPDATE agent_profiles SET model = 'example-other'`)
  expect(await server.ask(id, 'How many?')).toEqual({ status: 'answered', text: 'Seven.' })
  expect(server.provider.requests[0]).toMatchObject({ model: MODEL.model, maxOutputTokens: 4000 })
  expect(server.rows()).toMatchObject([
    {
      ...{ app_id: id, day: todayKey(server.clock.now), status: 'done', tokens: 120 },
      ...{ cost_usd: 0.14, provider: MODEL.providerId, model: MODEL.model },
    },
  ])
  expect(server.apps.read(id).today).toEqual({ tokens: 120, cost: 0.14, calls: 1, unknown: 0 })
})

test('without a model, a provider or a key it is refused in words, and nothing is asked or stored', async () => {
  let key = true
  const server = askDesk([], {
    provider: () => {
      throw new TurnError(key ? 'no_key' : 'provider_removed')
    },
  })
  const id = await server.asking()
  expect(await server.ask(id)).toMatchObject({ reason: expect.stringContaining('has no key') })
  key = false
  await server.apps.change(id, { model: null })
  expect(await server.ask(id)).toEqual(refused('Choose a model for this app.'))
  await server.apps.change(id, { model: { providerId: 'gone', model: 'x' } })
  expect(await server.ask(id)).toEqual(
    refused('The provider of this app’s model was removed. Choose another model.'),
  )
  // An agent of another engine has no key that Score may use.
  await server.apps.change(id, { model: null, asksModel: false })
  server.db.sqlite.exec(`UPDATE agent_profiles SET engine = 'codex'`)
  expect(await server.apps.change(id, { asksModel: true })).toMatchObject({ model: null })
  await server.apps.remove(id)
  await expect(server.ask(id)).rejects.toMatchObject({ status: 404 })
  expect(server.rows()).toEqual([])
})

test('while Score is held or closing no question is asked', async () => {
  let why: string | null = 'Something is unclear.'
  const server = askDesk([], { frozen: () => why })
  const id = await server.asking()
  const held = refused('Score starts no new work right now.')
  expect(await server.ask(id)).toEqual(held)
  why = null
  await server.asker.close()
  expect(await server.ask(id)).toEqual(held)
  expect(server.rows()).toEqual([])
})

test('while everyone is paused no app asks a model, and after it the app asks again', async () => {
  const server = askDesk([says('Seven.')])
  const id = await server.asking()
  const pause = (at: string | null) => server.db.tx((sqlite) => setTeamPaused(sqlite, at))
  pause('2026-12-23T08:00:00.000Z')
  // The app isn't told that a person paused everyone.
  expect(await server.ask(id)).toEqual(refused('Score starts no new work right now.'))
  expect(server.rows()).toEqual([])
  expect(server.provider.requests).toEqual([])
  expect(server.apps.read(id).paused).toBe(true)
  await server.apps.change(id, { asksModel: false })
  // It does nothing by itself, so nothing of it is paused.
  expect(server.apps.read(id).paused).toBe(false)
  await server.apps.change(id, { asksModel: true })
  pause(null)
  expect(server.apps.read(id).paused).toBe(false)
  expect(await server.ask(id)).toEqual({ status: 'answered', text: 'Seven.' })
})

test('the limit is kept before the call: a sentence for each way it can be too much', async () => {
  // Its own share of the limit is stored first; 4,000 for the answer is most of it.
  const server = askDesk(() => says('Yes.', usage(1000, 3100)))
  const id = await server.asking({ tokensPerDay: 4000 })
  const reason = async () => ((await server.ask(id)) as { reason?: string }).reason
  const limits = (tokensPerDay: number, moneyPerDay: number | null = null) =>
    server.apps.change(id, { limits: { tokensPerDay, moneyPerDay } })
  expect(await reason()).toBe('This question could use more than the limit for a whole day.')
  await limits(8000)
  expect(await reason()).toBe(undefined)
  expect(await reason()).toBe('Too little is left of the limit for today. It starts again at 00:00.') // prettier-ignore
  await limits(4100)
  expect(await reason()).toBe('The limit for today is used up. It starts again at 00:00.')
  // The first cost $7.20, and one can cost a little over $8.
  await limits(100_000, 7)
  expect(await reason()).toBe('The limit for today is used up. It starts again at 00:00.')
  await limits(100_000, 16)
  expect(await reason()).toBe(undefined)
  expect(server.rows()).toHaveLength(2)
  // The next day is new, and the day before stays used when the clock goes back.
  await limits(8000)
  server.clock.now += DAY
  expect(await reason()).toBe(undefined)
  server.clock.now -= DAY
  expect(await reason()).toBe('The limit for today is used up. It starts again at 00:00.')
})

test('with an amount set, an unknown price or an unknown cost earlier in the day stops it; without one it is only unknown', async () => {
  const server = askDesk(() => says('Yes.'))
  const id = await server.asking()
  await server.apps.change(id, { model: { ...MODEL, model: 'unpriced' } })
  expect(await server.ask(id)).toMatchObject({ status: 'answered' })
  expect(server.apps.read(id).today).toMatchObject({ tokens: 120, cost: null, calls: 1 })
  await server.apps.change(id, { limits: { tokensPerDay: 100_000, moneyPerDay: 1000 } })
  expect(await server.ask(id)).toEqual(refused('The price of this model isn’t known.'))
  await server.apps.change(id, { model: MODEL })
  expect(await server.ask(id)).toEqual(
    refused(
      'What today’s questions cost isn’t known, so the amount for a day can’t be kept. It starts again at 00:00.',
    ),
  )
  expect(server.rows()).toHaveLength(1)
})

test('turned off or deleted during a question, the app gets no answer, but the cost counts', async () => {
  const server = askDesk(() => [{ wait: 1 }, ...says('Late.')])
  for (const act of ['off', 'delete'] as const) {
    const id = await server.asking()
    const answer = server.ask(id)
    if (act === 'off') await server.apps.change(id, { asksModel: false })
    else await server.apps.remove(id)
    // The first timer is that of the provider.
    server.timer.step()
    expect(await answer, act).toEqual(OFF)
    expect(server.rows().at(-1), act).toMatchObject({ app_id: id, status: 'done', tokens: 120 })
  }
})

test('two at once for one app and four in all; one that is closed or takes a minute counts whole', async () => {
  const server = askDesk(() => HANGS)
  const [one, two, three] = [await server.asking(), await server.asking(), await server.asking()]
  const left = new AbortController()
  const first = server.ask(one, 'a', left.signal)
  const rest = [server.ask(one), server.ask(two), server.ask(two)]
  const busy = refused('Other questions are still being answered. Ask again in a moment.')
  expect(await server.ask(one)).toEqual(busy)
  expect(await server.ask(three)).toEqual(busy)
  left.abort()
  expect(await first).toEqual(SILENT)
  // Its place is free again.
  rest.push(server.ask(three))
  await settled()
  expect(new Set(server.timer.waits)).toEqual(new Set([60_000, 270_000]))
  const start = server.timer.time
  while (server.rows().some(({ status }) => status === 'reserved') && server.timer.step())
    await settled()
  expect(server.timer.time - start).toBe(60_000)
  expect(await Promise.all(rest)).toEqual([SILENT, SILENT, SILENT, SILENT])
  expect(server.rows().map(({ status }) => status)).toEqual(Array(5).fill('unknown'))
  const { today } = server.apps.read(two)
  expect(today).toMatchObject({ calls: 2, unknown: 2 })
  expect(today.tokens).toBeGreaterThan(8000)
})

test('no key and no address reaches the app, whatever the provider throws or writes', async () => {
  const key = 'sk-Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb3dEf6h'
  const thrown: unknown[] = [
    new Error(`401 from ${ADDRESS}/v1 with ${key}`),
    new ModelError('auth', { status: 401 }),
    new ModelError('incomplete'),
    { message: key },
  ]
  const provider: ModelProvider = {
    listModels: async () => [],
    async *stream() {
      const next = thrown.shift()
      if (next) throw next
      yield { kind: 'text', text: `Ask ${ADDRESS}/v1 with ${key}.` }
      yield { kind: 'finish', reason: 'stop', calls: [], usage: usage(1, 1), state: null }
    },
  }
  const server = askDesk([], { provider: () => provider })
  const id = await server.asking()
  for (let i = 0; i < 4; i++) expect(await server.ask(id)).toEqual(SILENT)
  // Only what was turned down with a status can't have cost anything.
  expect(server.rows().map(({ status }) => status)).toEqual(['unknown', 'failed', 'unknown', 'unknown']) // prettier-ignore
  const { text } = (await server.ask(id)) as { text: string }
  expect(text).toBe('Ask [redacted]/v1 with [redacted].')
})

test('an answer that is cut, empty, refused or asks for a tool isn’t passed on; a model that is gone is named', async () => {
  const end = (reason: 'length' | 'refused' | 'stop', text: string, calls: { callId: string; name: string; args: unknown }[] = []) => [
    { event: { kind: 'text' as const, text } },
    { event: { kind: 'finish' as const, reason, calls, usage: usage(9, 1), state: null } },
  ] // prettier-ignore
  const server = askDesk([
    end('length', 'Half an'),
    end('refused', 'No'),
    end('stop', ' \n'),
    end('stop', 'Yes', [{ callId: '1', name: 'read_file', args: {} }]),
    [{ fail: 'model_unavailable' }],
    says('Free', usage(0, 0)),
  ])
  const id = await server.asking()
  const answers = []
  for (let i = 0; i < 6; i++) answers.push(await server.ask(id))
  const gone = refused('The provider doesn’t offer this app’s model. Choose another model.')
  const free = { status: 'answered', text: 'Free' }
  expect(answers).toEqual([refused('The answer was too long.'), SILENT, SILENT, SILENT, gone, free])
  // Numbers that can't be true are none.
  expect(server.rows().map(({ status }) => status)).toEqual([...Array(4).fill('done'), 'failed', 'unknown']) // prettier-ignore
})

test('a question ends once: an end that comes after a restart changes nothing', async () => {
  const server = askDesk(() => HANGS)
  const id = await server.asking()
  const answer = server.ask(id)
  const [{ id: call }] = server.rows() as [{ id: string }]
  expect(server.db.tx((sqlite) => settleOpen(sqlite, 'then'))).toBe(1)
  const before = server.rows()
  expect(before).toMatchObject([{ status: 'unknown', ended_at: 'then' }])
  server.db.tx((sqlite) => settle(sqlite, call, { status: 'done', tokens: 1, usd: 0 }, 'late'))
  await server.asker.close()
  await answer
  expect(server.rows()).toEqual(before)
})

test('U3-6c: a question has no field for tools, a history, a chat or an app', () => {
  expectTypeOf<keyof AppQuestion>().toEqualTypeOf<'model' | 'prompt' | 'maxOutputTokens'>()
})
