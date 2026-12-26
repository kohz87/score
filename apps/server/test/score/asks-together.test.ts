import { expect, test } from 'vitest'
import { all, asksWorld, ONCE } from './asks-helpers.ts'
import { engineSuite } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'

// One press for a list, and the question a connector's server asks itself (RT.R3-31).
engineSuite()

for (const asksBy of ['result', 'stream'] as const)
  test(`nine mails are one card and one press more for the server’s own question (${asksBy})`, async () => {
    const w = await asksWorld({ asksBy })
    await w.find()
    const step = w.trash(1, 2, 3, 4, 5, 6, 7, 8, 9)
    const card = await w.card()
    expect(card).toMatchObject({
      title: 'Move 9 conversations to the trash',
      choices: ['once', 'session', 'deny'],
      list: { asks: 'score', server: 'Gmail', tool: 'trash_thread', next: null },
    })
    expect(card.list!.calls[0]).toMatchObject({
      names: [
        {
          ...{ what: 'Winter sale: 40% off lamps', who: 'Lamp Shop <news@lamps.example>' },
          when: '2026-12-23',
        },
      ],
      args: [],
      ticked: null,
      state: 'waiting',
    })
    expect(w.sent()).toEqual([])
    await w.press('once', { ticked: all(card) })
    // Nobody has read its words yet.
    const theirs = await w.pressGmail()
    expect(theirs).toMatchObject({ title: 'Gmail asks about 9 calls', list: { asks: 'server' } })
    expect(await step).toBe('done')
    expect(w.errors).toEqual([])
    expect(w.asked()).toHaveLength(2)
    expect(w.answered()).toEqual([])
    // Number 8 is on hold at the server.
    const wanted = w.ids.slice(0, 9).filter((_, at) => at !== 7)
    expect(w.gmail.trashed).toEqual(wanted)
    const [done] = w.asked()
    expect(done!.list!.calls.map(({ state }) => state)).toEqual([
      ...Array<string>(7).fill('done'),
      ...['refused', 'done'],
    ])
    expect(done!.list!.calls[7]!.note).toBe('This conversation is on hold and can’t be moved.')
    expect(done!.list!.calls[0]!.said).toContain('Gmail wants to move this conversation')
    expect(w.confirms()).toHaveLength(9)
    expect([...w.results.values()].slice(1).map(({ state }) => state)).toEqual([
      ...Array<string>(7).fill('ok'),
      ...['error', 'ok'],
    ])
    expect(w.toolRows().slice(1)).toMatchObject(
      Array.from({ length: 9 }, () => ({ allowed_by: 'grant', approval_id: card.id })),
    )
  })

test('what the person leaves out isn’t sent, and the model hears it', async () => {
  const w = await asksWorld()
  await w.find()
  const step = w.trash(1, 2, 3)
  await w.card()
  await w.press('once', { ticked: [1, 3] })
  expect(await w.pressGmail()).toMatchObject({ list: { calls: [{ n: 1 }, { n: 2 }] } })
  await step
  expect(w.gmail.trashed).toEqual([w.ids[0], w.ids[2]])
  expect(w.results.get('r:2:2')).toMatchObject({
    state: 'error',
    text: 'The person left this one out of the list. Leave it as it is.',
  })
  expect(w.asked()[0]!.list!.calls.map(({ state }) => state)).toEqual(['done', 'left_out', 'done'])
})

test('a list takes no answer without its ticks, and none that isn’t on it', async () => {
  const w = await asksWorld()
  const step = w.trash(1, 2)
  await w.card()
  for (const wrong of [{}, { ticked: [] }, { ticked: [3] }, { ticked: [1], answer: ONCE }])
    await expect(w.answer('once', wrong)).rejects.toThrow()
  expect(w.sent()).toEqual([])
  await w.press('deny')
  expect(await step).toBe('done')
  expect(w.gmail.trashed).toEqual([])
  expect(w.sent()).toEqual([])
})

test('the server’s card needs an answer that fits its question', async () => {
  const w = await asksWorld()
  await w.find()
  const step = w.trash(10)
  await w.card()
  await w.press('once')
  const second = await w.card()
  expect(second).toMatchObject({
    title: 'Gmail asks',
    choices: ['once', 'deny'],
    list: { asks: 'server', calls: [{ names: [{ what: 'Summer plans' }] }] },
  })
  expect(second.list!.calls[0]!.said).toContain('Other people can see this conversation too')
  await expect(w.answer('once', {})).rejects.toThrow()
  await expect(w.answer('once', { answer: { approval_choice: 'EVERYTHING' } })).rejects.toThrow()
  expect(w.gmail.trashed).toEqual([])
  await w.press('once', { answer: ONCE })
  await step
  expect(w.gmail.trashed).toEqual([w.ids[9]])
})

for (const asksBy of ['result', 'stream'] as const)
  test(`a tool that runs without asking: what its server asks comes on one card (${asksBy})`, async () => {
    const w = await asksWorld({ asksBy, level: 'run' })
    await w.find()
    const step = w.trash(1, 2, 3)
    const card = await w.card()
    expect(card).toMatchObject({ title: 'Gmail asks about 3 calls', list: { asks: 'server' } })
    expect(card.list!.calls.map(({ said }) => said)).toEqual([
      expect.stringContaining('Winter sale'),
      expect.stringContaining('Your weekly digest'),
      expect.stringContaining('New sign-in'),
    ])
    await w.press('once', { ticked: [1, 2], answer: ONCE })
    expect(await step).toBe('done')
    expect(w.gmail.trashed).toEqual(w.ids.slice(0, 2))
    expect(w.asked()).toHaveLength(1)
    expect(w.results.get('r:2:3')!.text).toContain('The person left this one out')
    expect(w.asked()[0]!.list!.calls.map(({ state }) => state)).toEqual([
      ...['done', 'done', 'left_out'],
    ])
  })

test('a no to the server’s question goes to the server as a no', async () => {
  const w = await asksWorld({ level: 'run' })
  const step = w.trash(1)
  await w.card()
  await w.press('deny')
  await step
  expect(w.gmail.trashed).toEqual([])
  expect(w.confirms()).toEqual([])
  expect(w.sent().at(-1)!.params['inputResponses']).toEqual({
    approval_choice: { action: 'decline' },
  })
  expect(w.results.get('r:1:1')).toMatchObject({ state: 'error' })
})

test('one at a time: the second card offers the next ones, for this tool and this shape', async () => {
  const w = await asksWorld()
  await w.find()
  for (const n of [1, 2]) {
    const step = w.trash(n)
    const card = await w.card()
    expect(card.title).toBe('Move 1 conversation to the trash')
    expect(card.list!.next).toBe(n === 1 ? null : 25)
    await w.press('once', n === 1 ? {} : { next: true })
    await w.pressGmail()
    await step
  }
  // These ask nobody at Score. Gmail's own question about a call that nobody saw listed still comes to the person.
  const third = w.trash(3)
  const card = await w.card()
  expect(card.list).toMatchObject({ asks: 'server', calls: [{ n: 1 }] })
  await w.press('once', { answer: ONCE })
  await third
  expect(w.gmail.trashed).toEqual(w.ids.slice(0, 3))
  expect(w.asked()[2]!.list!.calls).toMatchObject([
    { listed: true, ticked: true, state: 'done' },
    { listed: false, ticked: null, state: 'done' },
  ])
  // Another shape ends it.
  const other = w.step(['trash_thread', { threadId: w.ids[3], quiet: true }])
  expect((await w.card()).list!.asks).toBe('score')
  await w.press('deny')
  await other
  const again = w.trash(5)
  expect((await w.card()).list!.asks).toBe('score')
  await w.press('deny')
  await again
})

test('after an error the next ones are asked again', async () => {
  const w = await asksWorld()
  await w.find()
  for (const [n, next] of [
    [1, false],
    [2, true],
  ] as const) {
    const step = w.trash(n)
    await w.card()
    await w.press('once', { next })
    await w.pressGmail()
    await step
  }
  const held = w.trash(8)
  await w.card()
  await w.press('once', { answer: ONCE })
  await held
  const step = w.trash(3)
  expect((await w.card()).list!.asks).toBe('score')
  await w.press('deny')
  await step
})

test('Stop ends the wait: nothing goes out, and what waited stays without a result', async () => {
  const w = await asksWorld()
  const step = w.trash(1, 2)
  await w.card()
  w.stop.abort()
  expect(await step).toBe('stopped')
  await tick()
  expect([w.sent(), w.results.size, w.gmail.trashed]).toEqual([[], 0, []])
})

test('Stop while the server’s question waits: no yes goes out', async () => {
  const w = await asksWorld({ level: 'run' })
  const step = w.trash(1, 2)
  await w.card()
  w.stop.abort()
  expect(await step).toBe('stopped')
  expect([w.confirms(), w.gmail.trashed]).toEqual([[], []])
})

test('nobody answers for an hour: the same end as for approvals', async () => {
  const w = await asksWorld({ level: 'run' })
  const step = w.trash(1)
  await w.card()
  while (w.asked()[0]!.status === 'pending') {
    w.clock.step()
    await tick()
  }
  await step
  expect(w.asked()[0]).toMatchObject({ status: 'expired' })
  expect(w.gmail.trashed).toEqual([])
  expect(w.results.get('r:1:1')!.text).toContain('Nobody answered the question of the server')
})

test('no call is sent twice unless the server said that it did nothing', async () => {
  const w = await asksWorld()
  await w.find()
  const step = w.trash(1, 2)
  const card = await w.card()
  await w.press('once', { ticked: all(card) })
  await w.pressGmail()
  await step
  // The first learns the way (one refusal), then each goes once with its question and once with the answer.
  const states = w.sent().map(({ params }) => Boolean(params['requestState']))
  expect(states).toEqual([false, false, false, true, true])
  expect(w.gmail.trashed).toEqual(w.ids.slice(0, 2))
  const later = w.trash(3)
  await w.card()
  await w.press('once')
  await w.pressGmail()
  await later
  expect(w.sent()).toHaveLength(7)
})

test('a mail that nobody looked up stands there with its id, and the server’s words about it are asked', async () => {
  const w = await asksWorld()
  const step = w.trash(1)
  expect((await w.card()).list!.calls[0]).toMatchObject({
    ...{ names: [], args: [{ name: 'threadId', value: w.ids[0] }] },
  })
  await w.press('once')
  expect((await w.card()).list).toMatchObject({ asks: 'server' })
  await w.press('once', { answer: ONCE })
  await step
  expect(w.gmail.trashed).toEqual([w.ids[0]])
})
