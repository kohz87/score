import fc from 'fast-check'
import { expect, test } from 'vitest'
import { all, asksWorld, ONCE, type AsksWorld } from './asks-helpers.ts'
import { engineSuite } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'

// Asked together, run in the order of the model; and a card ends with the call it is about (RT.R3-31).
engineSuite()

/** What went to Gmail, in its order: one entry for each call, however often it was sent. */
const order = (w: AsksWorld) => {
  const all = w.services.sent
    .filter(({ body }) => body.includes('"tools/call"'))
    .map(({ body }) => {
      const { params } = JSON.parse(body) as {
        params: { name: string; arguments: { threadId?: string; q?: string } }
      }
      return params.arguments.threadId ?? `search ${params.arguments.q}`
    })
  return all.filter((one, at) => one !== all[at - 1])
}

test('A, B, A: one card for both A, and B runs between them', async () => {
  const w = await asksWorld()
  const [first, second] = w.ids
  const step = w.step(
    ['trash_thread', { threadId: first }],
    ['search_threads', { q: 'between' }],
    ['trash_thread', { threadId: second }],
  )
  const card = await w.card()
  expect(card.list!.calls).toHaveLength(2)
  await w.press('once', { ticked: all(card) })
  // Nobody looked the subjects up, so Gmail's own words are asked too: each before the next call goes.
  await w.card()
  expect(order(w)).toEqual([first])
  await w.press('once', { answer: ONCE })
  await w.card()
  expect(order(w)).toEqual([first, 'search between', second])
  await w.press('once', { answer: ONCE })
  expect(await step).toBe('done')
  expect(w.gmail.trashed).toEqual([first, second])
})

test('two calls about the same thing: the second begins only when the first is done', async () => {
  const w = await asksWorld({ level: 'run' })
  const [first] = w.ids
  const step = w.step(
    ['trash_thread', { threadId: first }],
    ['trash_thread', { threadId: first, untrash: true }],
  )
  const card = await w.card()
  expect(card.list!.calls).toHaveLength(1)
  expect(w.results.size).toBe(0)
  await w.press('deny')
  await w.card()
  expect(w.results.size).toBe(1)
  await w.press('deny')
  await step
})

test('any mix of calls: each tool’s calls go out in the order of the model, whatever is asked', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.nat(8), { minLength: 2, maxLength: 7 }),
      fc.boolean(),
      async (picks, known) => {
        const w = await asksWorld()
        if (known) await w.find()
        const before = order(w).length
        // 0 to 2 look for something, the others move a mail; the same mail may come twice.
        const calls = picks.map((n, at): [string, object] =>
          n < 3
            ? ['search_threads', { q: `s${at}` }]
            : ['trash_thread', { threadId: w.ids[n - 1], note: at }],
        )
        let over = false
        const step = w.step(...calls).finally(() => (over = true))
        while (!over) {
          await tick(2)
          const card = w.asked().find(({ status }) => status === 'pending')
          if (card)
            await w.press('once', {
              ticked: all(card),
              ...(card.list!.asks === 'server' ? { answer: ONCE } : {}),
            })
        }
        expect(await step).toBe('done')
        const wanted = calls.map(([, args]) => {
          const { threadId, q } = args as { threadId?: string; q?: string }
          return threadId ?? `search ${q}`
        })
        // A question lets the next one go first and comes back: the first time of each counts.
        const seen = order(w).slice(before)
        const firsts = seen.filter((one, at) => seen.indexOf(one) === at)
        expect(firsts).toEqual(wanted.filter((one, at) => wanted.indexOf(one) === at))
        // Nothing runs before a search that stood between two of them.
        for (const [at, one] of wanted.entries())
          if (one.startsWith('search'))
            for (const later of wanted.slice(at + 1))
              if (!wanted.slice(0, at).includes(later))
                expect(seen.indexOf(later)).toBeGreaterThan(seen.indexOf(one))
        expect(w.errors).toEqual([])
      },
    ),
    { numRuns: 25 },
  )
}, 120_000)

test('Gmail ends a call while its question waits: the card is closed and the run goes on', async () => {
  const w = await asksWorld({ level: 'run', asksBy: 'stream' })
  const step = w.trash(1)
  const card = await w.card()
  w.gmail.hangUp()
  await step
  expect(w.asked()[0]).toMatchObject({ actionable: false, closedReason: 'call_ended' })
  expect(w.sqlite.prepare("SELECT status FROM runs WHERE id = 'r'").get()).toEqual({
    status: 'running',
  })
  // A press that comes now is taken by nobody.
  expect(await w.answer('once', { ticked: all(card), answer: ONCE })).toBe(false)
  expect([w.confirms(), w.gmail.trashed]).toEqual([[], []])
})

test('one of two calls ends while both wait: the other is still asked, and only it can be allowed', async () => {
  const w = await asksWorld({ level: 'run', asksBy: 'stream' })
  const step = w.trash(1, 2)
  const card = await w.card()
  expect(card.list!.calls).toHaveLength(2)
  w.gmail.hangUp(w.ids[0])
  while (w.asked()[0]!.list!.calls[0]!.state === 'waiting') await tick(2)
  expect(w.asked()[0]).toMatchObject({ actionable: true })
  await expect(w.answer('once', { ticked: [1], answer: ONCE })).rejects.toThrow()
  await w.press('once', { ticked: [1, 2], answer: ONCE })
  await step
  expect(w.gmail.trashed).toEqual([w.ids[1]])
  expect(w.confirms()).toHaveLength(1)
})

test('the call ends between the person’s yes and the server: none is written down as sent', async () => {
  const later = { work: () => Promise.resolve() }
  const w = await asksWorld({ level: 'run', asksBy: 'stream', resume: () => later.work() })
  const step = w.trash(1)
  await w.card()
  later.work = async () => {
    w.gmail.hangUp()
    await tick(20)
  }
  await w.press('once', { answer: ONCE })
  await step
  // The answer comes back after the call is over.
  await tick(50)
  // Nor was it tried: the database would have refused it.
  expect([w.confirms(), w.gmail.trashed, w.errors]).toEqual([[], [], []])
})
