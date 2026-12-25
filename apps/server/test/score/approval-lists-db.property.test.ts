import fc from 'fast-check'
import { expect, test } from 'vitest'
import { wordsOfGmail } from '../../src/fake/connector-gmail.ts'
import { asksWorld, ONCE, type AsksWorld } from './asks-helpers.ts'
import { engineSuite } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'

// Decision 228, held by the database (0158): no call is ever confirmed to a server that a person did not see listed, ticked and
// allowed. Tried from both sides: whatever a person presses over the real parts, and whatever a broken Score would write.
engineSuite()

const refuses = (work: () => unknown) => {
  let error: unknown = null
  try {
    work()
  } catch (caught) {
    error = caught
  }
  return String(error)
}
const confirm = (w: AsksWorld, requestId: string, approvalId: string, round = 1) =>
  refuses(() =>
    w.db.tx((sqlite) =>
      sqlite
        .prepare(
          'INSERT INTO server_confirms (request_id, round, approval_id, at) VALUES (?, ?, ?, ?)',
        )
        .run(requestId, round, approvalId, '2026-12-25T00:00:00.000Z'),
    ),
  )

const WORDINGS = ['', '', ' It is deleted for good.', ' Endgültig.', ' 12 more', '\u200b']

test('whatever is ticked and answered: a yes only for what was seen, ticked and allowed, and by a press only to words read before', async () => {
  let byPressAtAll = 0
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('result' as const, 'stream' as const),
      fc.shuffledSubarray([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], {
        minLength: 5,
        maxLength: 12,
      }),
      fc.infiniteStream(
        fc.record({ yes: fc.nat(9), out: fc.constantFrom(0, 0, 0, 1, 2, 5), good: fc.nat(3) }),
      ),
      fc.constantFrom(true, true, true, false),
      fc.array(fc.constantFrom(...WORDINGS), { minLength: 1, maxLength: 3 }),
      fc.constantFrom(1, 1, 2),
      async (asksBy, mails, presses, lookedUp, wordings, times) => {
        const w = await asksWorld({ asksBy })
        Object.assign(w.gmail, { times })
        // In which of its wordings it asked about a mail. It never changes.
        const said = new Map(mails.map((n, at) => [w.ids[n - 1]!, wordings[at % wordings.length]!]))
        w.gmail.wording = (mail) => wordsOfGmail({ ...mail, shared: false }) + said.get(mail.id)!
        if (lookedUp) await w.find()
        /** What was read about a mail: without its names on the card nothing of the question is open, so it is the whole of it. */
        const read = (id: string) =>
          lookedUp ? said.get(id)! : w.gmail.wording(w.gmail.mails.find((one) => one.id === id)!)
        /** What the person allowed at any card, and the wordings they answered for good, with the moment. */
        const allowed = new Set<string>()
        const good = new Set<string>()
        const mailOf = new Map<string, string>()
        const pressed = new Set<string>()
        for (let from = 0; from < mails.length; from += 3) {
          const some = mails.slice(from, from + 3)
          const known = new Set(good)
          let over = false
          const step = w.trash(...some).finally(() => (over = true))
          while (!over) {
            await tick(2)
            const card = w.asked().find((one) => one.status === 'pending')
            if (!card) continue
            const { yes, out, good: may } = presses.next().value
            const remember = may > 0
            const ticked = card.list!.calls.map(({ n }) => n).filter((n) => !((out >> n) & 1))
            if (yes === 0 || ticked.length === 0) {
              await w.press('deny')
              continue
            }
            const rows = w.sqlite
              .prepare('SELECT n, request_id AS id FROM approval_list_calls WHERE approval_id = ?')
              .all(card.id) as { n: number; id: string }[]
            const mail = (id: string) => w.ids[some[Number(id.split(':')[2]) - 1]! - 1]!
            for (const { n, id } of rows) {
              mailOf.set(id, mail(id))
              if (!ticked.includes(n)) continue
              allowed.add(id)
              if (card.list!.remember && remember) good.add(read(mail(id)))
            }
            const theirs = card.list!.asks === 'server'
            if (theirs) expect(card.list!.remember!.open.length > 0).toBe(lookedUp)
            await w.press('once', {
              ticked,
              ...(theirs ? { answer: ONCE, ...(card.list!.remember ? { remember } : {}) } : {}),
            })
          }
          await step
          const byPress = w.sqlite
            .prepare(
              `SELECT c.request_id AS id, c.round FROM server_confirms c JOIN approval_lists l ON l.approval_id = c.approval_id
               WHERE l.asks = 'score'`,
            )
            .all()
          for (const { id, round } of byPress) {
            if (pressed.has(String(id))) continue
            pressed.add(String(id))
            expect(round).toBe(1)
            // These very words had been read before this step, or on a card of this one.
            expect([...known, ...good]).toContain(read(mailOf.get(String(id))!))
          }
        }
        byPressAtAll += pressed.size
        for (const { request_id: id } of w.confirms()) expect(allowed).toContain(id)
        const may = [...allowed].map((id) => mailOf.get(id))
        for (const id of w.gmail.trashed) expect(may).toContain(id)
        // Nothing twice.
        expect(new Set(w.gmail.trashed).size).toBe(w.gmail.trashed.length)
        expect(w.errors).toEqual([])
      },
    ),
    { numRuns: 60 },
  )
  // The property says nothing when no press ever answers.
  expect(byPressAtAll).toBeGreaterThan(10)
}, 120_000)

test('a yes that nobody gave is refused by the database, also when the code asks for it', async () => {
  const w = await asksWorld()
  await w.find()
  const step = w.trash(1, 2)
  const card = await w.card()
  // Seen, and not answered yet.
  expect(confirm(w, 'r:2:1', card.id)).toMatch(/nobody (?:allowed|read) this/)
  await w.press('once', { ticked: [1] })
  await w.pressGmail()
  await step
  // Left out; over; and one that was on no card.
  for (const id of ['r:2:2', 'r:2:1', 'r:2:3'])
    expect(confirm(w, id, card.id, 2)).toMatch(/nobody (?:allowed|read) this|UNIQUE/)
  expect(w.confirms()).toHaveLength(1)
  const change = (sql: string) => refuses(() => w.db.tx((sqlite) => sqlite.exec(sql)))
  expect(change('UPDATE approval_list_calls SET ticked = 1 WHERE n = 2')).toContain('cannot change')
  expect(change("UPDATE approval_list_calls SET names = '[]'")).toContain('cannot change')
  expect(change("UPDATE server_confirms SET at = 'x'")).toContain('cannot change')
  expect(
    change(
      `INSERT INTO approval_list_calls (approval_id, n, request_id, digest, names, args, shown, listed)
       SELECT approval_id, 9, 'r:2:9', digest, names, args, shown, 1 FROM approval_list_calls WHERE n = 1 LIMIT 1`,
    ),
  ).toContain('cannot change')
  expect(
    change(
      `INSERT INTO approval_list_calls (approval_id, n, request_id, digest, names, args, shown, listed)
       SELECT approval_id, 9, 'r:2:9', digest, names, args, shown, 0 FROM approval_list_calls WHERE n = 1 LIMIT 1`,
    ),
  ).toContain('no more were allowed')
})

test('“the next ones” ends at the number the card named', async () => {
  const w = await asksWorld()
  await w.find()
  for (const next of [false, true]) {
    const step = w.trash(next ? 2 : 1)
    await w.card()
    await w.press('once', { next })
    await w.pressGmail()
    await step
  }
  w.db.tx((sqlite) => sqlite.exec('UPDATE approval_lists SET next_left = 1 WHERE next_left > 0'))
  const covered = w.trash(3)
  // Nobody saw it listed, so Gmail's question isn't answered for it.
  expect((await w.card()).list!.asks).toBe('server')
  await w.press('once', { answer: ONCE })
  await covered
  const step = w.trash(4)
  expect((await w.card()).list!.asks).toBe('score')
  await w.press('deny')
  await step
})
