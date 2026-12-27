import fc from 'fast-check'
import { expect, test } from 'vitest'
import { compactSession } from '../../src/runtimes/score/compact.ts'
import { fitHistory } from '../../src/runtimes/score/context.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { PictureHold, sentPictures } from '../../src/runtimes/score/held-pictures.ts'
import type { Entry, ModelRequest } from '../../src/runtimes/score/types.ts'
import { copyOf, engineSuite, chatTexts, ended, rows } from './engine-helpers.ts'
import {
  done,
  imagesOf,
  keep,
  message,
  say,
  sees,
  turnOf,
  wordsOf,
} from './chat-pictures-helpers.ts'

// What happens when a provider refuses a picture, or a request with pictures is too long (NEW A7-3, NEW A7-4).

engineSuite()

type Server = (request: ModelRequest) => FakeStep[]
const yes = [say('A cat.'), done]
const no: FakeStep[] = [{ fail: 'bad_request' }]
const full: FakeStep[] = [{ fail: 'context_full' }]
/** A provider that refuses every request with one of these pictures. */
const refuses =
  (...bad: string[]): Server =>
  (request) =>
    imagesOf(request).some((id) => bad.includes(id)) ? no : yes
/** One whose window holds this many pictures. */
const holds =
  (most: number): Server =>
  (request) =>
    imagesOf(request).length > most ? full : yes

const world = (server: Server, made = copyOf()) => {
  const on = sees(made, () => true, { scripts: server })
  const { db } = on
  return {
    ...on,
    /** A message with these pictures, answered: the pictures of each request, and what the person reads. */
    async asks(text: string, ...ids: string[]) {
      const before = on.provider.requests.length
      const known = new Set(rows(db, 'SELECT id FROM media').map(({ id }) => id))
      for (const id of new Set(ids)) if (!known.has(id)) keep(db, id)
      const said = message(db, text, ids)
      const { runId } = await on.engine.startRun(turnOf(db, [said], { input: text }))
      const { status } = await ended(db, runId)
      const requests = on.provider.requests.slice(before)
      return { status, texts: chatTexts(db, runId), requests, sent: requests.map(imagesOf) }
    },
  }
}
const REFUSED = /didn't see one of your pictures: its model's provider refused it/

test('a refused picture is remembered: the chat goes on with its other pictures and pays for no second refusal', async () => {
  const { asks, db } = world(refuses('bad'))
  await asks('One', 'cat')
  const two = await asks('Two', 'bad')
  expect(two.sent).toEqual([['cat', 'bad'], ['bad'], []])
  expect([two.status, two.texts.length, two.texts.at(-1)]).toEqual([
    ...['completed', 2],
    expect.stringMatching(REFUSED),
  ])
  const three = await asks('Three', 'dog')
  expect(three.sent).toEqual([['cat', 'dog']])
  expect(wordsOf(three.requests[0]!)).toContain("your model's provider refused it")
  // Nothing of this message was left out, so nothing is said.
  expect(three.texts).toEqual(['A cat.'])
  // Also after a restart.
  const again = world(refuses('bad'), copyOf(db))
  expect(await again.asks('Four')).toMatchObject({ sent: [['cat', 'dog']], texts: ['A cat.'] })
})

test('an older picture that is refused now is left out alone, and not a word is said of it', async () => {
  let bad: string[] = []
  const { asks } = world((request) => refuses(...bad)(request))
  await asks('One', 'cat')
  bad = ['cat']
  expect(await asks('Two', 'dog')).toMatchObject({
    ...{ sent: [['cat', 'dog'], ['dog']], texts: ['A cat.'] },
  })
  expect(await asks('Three', 'cow')).toMatchObject({ sent: [['dog', 'cow']], texts: ['A cat.'] })
})

test('another model gets the picture that the first one refused, in the same turn and in a later one', async () => {
  const made = copyOf()
  made.db.sqlite
    .prepare("UPDATE agent_profiles SET fallbacks = ? WHERE id = 'builder'")
    .run(JSON.stringify([{ providerId: 'example', model: 'second' }]))
  const { asks } = world((request) => {
    if (request.model === 'second') return yes
    return imagesOf(request).length > 0 ? no : [{ fail: 'model_unavailable' }]
  }, made)
  expect(await asks('One', 'cat')).toMatchObject({
    sent: [['cat'], [], ['cat']],
    texts: ['A cat.'],
  })

  const other = world((request) => (request.model === 'new' ? yes : refuses('cat')(request)))
  await other.asks('One', 'cat')
  other.db.sqlite.prepare("UPDATE agent_profiles SET model = 'new' WHERE id = 'builder'").run()
  expect((await other.asks('Two')).sent).toEqual([['cat']])
})

test('pictures that are too long for the window: the older go first, then half, then all, and the person is told', async () => {
  const { asks } = world(holds(2))
  await asks('One', 'm1', 'm2')
  const two = await asks('Two', 'm3', 'm4', 'm5', 'm6')
  expect([two.status, two.sent[0]!.length, two.sent[1]]).toEqual([
    ...['completed', 6],
    ['m3', 'm4', 'm5', 'm6'],
  ])
  expect(two.sent.at(-1)).toEqual(['m5', 'm6'])
  expect(two.sent.length).toBeLessThanOrEqual(4)
  expect(two.texts.at(-1)).toMatch(/didn't see 2 of your pictures: there was no room for them/)
  // Not tried in vain with each later message.
  const three = await asks('Three')
  expect([three.sent, three.texts]).toEqual([[['m5', 'm6']], ['A cat.']])

  const none = world(holds(0))
  const one = await none.asks('One', 'm1', 'm2')
  expect([one.status, one.sent.at(-1)]).toEqual(['completed', []])
  expect(one.texts.at(-1)).toMatch(/didn't see 2 of your pictures/)
  // It isn't the pictures: then it fails as ever.
  const never = await world(() => full).asks('One', 'm1', 'm2')
  expect(never.status).toBe('failed')
  expect(never.sent.length).toBeLessThanOrEqual(5)
})

test('a retry may show again what had no room, and a window that is too small for one picture still answers', async () => {
  let most = 0
  const { asks, engine, db } = world((request) => holds(most)(request))
  await asks('One', 'm1')
  most = 5
  const [{ id }] = rows(db, "SELECT id FROM messages WHERE author_kind = 'you'") as [{ id: string }]
  const { runId } = await engine.startRun(turnOf(db, [id], { retry: 'again' }))
  await ended(db, runId)
  expect(chatTexts(db, runId)).toEqual(['A cat.'])

  const made = copyOf()
  const on = sees(made, () => true, { windowOf: () => 4500, scripts: () => yes })
  const turn = turnOf(made.db, [message(made.db, 'What?', [keep(made.db, 'm1')])])
  const small = (await on.engine.startRun(turn)).runId
  expect((await ended(made.db, small)).status).toBe('completed')
  expect(on.provider.requests.map(imagesOf)).toEqual([[]])
  expect(chatTexts(made.db, small).at(-1)).toMatch(/there was no room for it/)
})

test('whatever a provider refuses or has no room for, a turn ends well after few requests, and tells what wasn’t seen', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.uniqueArray(fc.nat(9), { maxLength: 3 }),
      fc.nat(4),
      fc.array(fc.array(fc.nat(9), { maxLength: 3 }), { minLength: 2, maxLength: 5 }),
      async (bad, most, messages) => {
        const { asks } = world((request) => {
          const refused = refuses(...bad.map((n) => `m${n}`))(request)
          return refused === yes ? holds(most)(request) : refused
        })
        /** Those that this model was seen to refuse. */
        const refusals = new Map<string, number>()
        for (const [n, own] of messages.entries()) {
          const ids = own.map((id) => `m${id}`)
          const { status, sent, texts } = await asks(`Q${n}`, ...ids)
          expect(status).toBe('completed')
          expect(sent.length).toBeLessThanOrEqual(7)
          for (const request of sent) {
            expect(request.filter((id) => !ids.includes(id)).length).toBeLessThanOrEqual(3)
            expect(new Set(request).size).toBe(request.length)
          }
          expect(texts.length > 1).toBe(ids.some((id) => !sent.at(-1)!.includes(id)))
          // Alone in the last refused request, it is never sent again.
          for (const [id, times] of refusals)
            expect([id, times, sent.flat().includes(id)]).toEqual([id, times, false])
          const last = sent.at(-2)
          if (last?.length === 1 && bad.includes(Number(last[0]!.slice(1))))
            refusals.set(last[0]!, n)
        }
      },
    ),
    { numRuns: 40 },
  )
})

test('a tool’s picture that is refused goes, and the person’s stay, for the model saw those already', () => {
  const call = { callId: 'v', name: 'look', args: {}, started: true }
  const steps: Entry[] = [
    { seq: 0, turnId: 't', role: 'assistant', text: '', calls: [call] },
    {
      ...{ seq: 0, turnId: 't', role: 'tool' as const, text: '' },
      results: [{ callId: 'v', ok: true, text: 'The picture follows.', picture: 'page' }],
    },
  ]
  const inputPictures = [{ mediaId: 'cat', contentType: 'image/png', bytes: 9 }]
  const hold = new PictureHold()
  const request = (done: Entry[]) => {
    const { messages } = fitHistory({
      ...{ system: 'S', history: [], input: 'Now', inputPictures, steps: done, windowTokens: null },
      ...{ maxOutputTokens: 100, drop: 'none', pictures: true, held: hold.held },
    })
    return { messages, sent: sentPictures(messages, { inputPictures, steps: done }) }
  }
  expect(hold.answered(request([]).sent).size).toBe(0)
  expect(request(steps).sent).toEqual({ earlier: [], own: ['cat', 'page'] })
  expect(hold.afterRefusal(request(steps).sent)).toBe(true)
  const { messages, sent } = request(steps)
  expect(sent.own).toEqual(['cat'])
  expect(wordsOf({ messages })).toContain('[picture]')
  // Refused all the same: these pictures it took before, so it is something else.
  expect(hold.afterRefusal(sent)).toBe(false)
  expect(hold.answered(sent).size).toBe(0)
})

test('a summary says that there was a picture, and no reason that isn’t true', async () => {
  const asked: string[] = []
  await compactSession(
    {
      entries: [
        {
          ...{ seq: 1, turnId: 't', role: 'user' as const, text: 'Look.' },
          pictures: [{ mediaId: 'm1', contentType: 'image/png', bytes: 9 }],
        },
        { seq: 2, turnId: 't', role: 'assistant', text: 'A cat.' },
      ],
      ...{ coversTo: 2, target: { providerId: 'p', model: 'm', windowTokens: null } },
      signal: new AbortController().signal,
    },
    {
      provider: {
        listModels: () => Promise.resolve([]),
        async *stream(request) {
          await Promise.resolve()
          asked.push(wordsOf(request))
          yield { kind: 'text', text: 'A cat was shown.' }
          yield (done as { event: never }).event
        },
      },
      store: {
        ...{ beginCall: () => Promise.resolve(1), endCall: () => Promise.resolve() },
        ...{ commitStep: () => Promise.resolve(), think: () => Promise.resolve() },
        spend: () => Promise.resolve('ok' as const),
      },
      clock: { now: () => 0, sleep: () => new Promise(() => {}) },
    },
  )
  expect(asked).toEqual([expect.stringContaining('a picture was here')])
  expect(asked[0]).not.toMatch(/can't|guess|not shown/)
})
