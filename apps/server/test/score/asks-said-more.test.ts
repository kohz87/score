import { expect, test } from 'vitest'
import { beginLook } from '../../src/domain/looking/looks.ts'
import { mcpToolsFor, setMcpToolLevel } from '../../src/domain/mcp-servers/tools.ts'
import { wordsOfGmail } from '../../src/fake/connector-gmail.ts'
import { all, asksWorld, ONCE, type AsksWorld } from './asks-helpers.ts'
import { AT, engineSuite, rows } from './engine-helpers.ts'

// What the press on Score's card doesn't answer, also when the person answered the question for good (decision 228): words learned later, a second
// question, and a call that must not go on. Over the real gate, client and outbox.
engineSuite()

const bySide = (w: AsksWorld) => w.asked().map(({ list }) => list!.asks)
/** The person reads Gmail's question about another mail, and answers it for good. */
async function teach(w: AsksWorld) {
  await w.find()
  const step = w.trash(15)
  await w.card()
  await w.press('once')
  await w.pressGmail(true)
  await step
  expect(w.answered()).toHaveLength(1)
}
const never = (w: AsksWorld) => {
  const { serverId, name, toolDigest } = mcpToolsFor(w.sqlite, 'builder').find(
    (tool) => tool.name === 'trash_thread',
  )!
  w.db.tx((sqlite) => setMcpToolLevel(sqlite, { serverId, name, digest: toolDigest }, 'off', AT))
}

test('what the run learns after the press was on no card: the kept question isn’t it', async () => {
  const w = await asksWorld()
  await teach(w)
  w.known.forget('r')
  // Nobody looked them up, so the card shows ids.
  w.gmail.wording = (mail) => {
    // By now the server has told the run what each of them is called.
    w.known.read({ runId: 'r', serverId: 'gmail' }, { structuredContent: w.gmail.mails })
    return wordsOfGmail(mail)
  }
  const step = w.trash(1, 2)
  const card = await w.card()
  expect(card.list!.calls.map(({ names }) => names)).toEqual([[], []])
  await w.press('once', { ticked: all(card) })
  expect((await w.card()).list!.asks).toBe('server')
  expect(w.confirms()).toHaveLength(1)
  await w.press('deny')
  await step
  expect(w.gmail.trashed).toEqual([w.ids[14]])
})

for (const asksBy of ['result', 'stream'] as const)
  test(`a press answers one question; a second about the same call comes to the person (${asksBy})`, async () => {
    const w = await asksWorld({ asksBy })
    await teach(w)
    w.gmail.times = 2
    const step = w.trash(1)
    await w.card()
    await w.press('once')
    const second = await w.card()
    expect(second.list).toMatchObject({ asks: 'server', calls: [{ n: 1 }] })
    expect([w.confirms().length, w.gmail.trashed]).toEqual([2, [w.ids[14]]])
    // Score itself knew that; the database, which refuses it too, wasn't tried.
    expect(w.errors).toEqual([])
    await w.press('once', { answer: ONCE })
    await step
    expect(w.gmail.trashed).toEqual([w.ids[14], w.ids[0]])
    expect(new Set(w.confirms().map((row) => row['approval_id'])).size).toBe(3)
  })

test('a server that asks for ever gets three questions through, and no more', async () => {
  for (const asksBy of ['result', 'stream'] as const) {
    const w = await asksWorld({ asksBy })
    await teach(w)
    w.gmail.times = 9
    const step = w.trash(1)
    await w.card()
    await w.press('once')
    for (let round = 2; round <= 3; round += 1) {
      await w.card()
      await w.press('once', { answer: ONCE })
    }
    await step
    expect([w.confirms().length, w.asked().length, w.gmail.trashed]).toEqual([4, 5, [w.ids[14]]])
    expect(w.results.get('r:3:1')!.state).toBe('error')
  }
})

test('the rule becomes Never while the call is on its way: the press answers nothing any more', async () => {
  const w = await asksWorld()
  await teach(w)
  w.gmail.wording = (mail) => {
    never(w)
    return wordsOfGmail(mail)
  }
  const step = w.trash(1)
  await w.card()
  await w.press('once')
  // The question was answered for good, so only the look before the yes can stop it.
  const card = await w.card()
  expect(card.list!.asks).toBe('server')
  expect(w.confirms()).toHaveLength(1)
  await w.press('deny')
  await step
  expect(w.gmail.trashed).toEqual([w.ids[14]])
})

test('the rule becomes Never between the answer and the yes to the server: none goes out', async () => {
  const later: { work: () => void } = { work: () => undefined }
  const w = await asksWorld({ level: 'run', resume: () => Promise.resolve(later.work()) })
  const step = w.trash(1)
  await w.card()
  later.work = () => never(w)
  await w.press('once', { answer: ONCE })
  await step
  expect([w.confirms(), w.gmail.trashed]).toEqual([[], []])
})

test('nobody watches: neither a press nor a card answers a server', async () => {
  for (const level of ['ask', 'run'] as const) {
    const w = await asksWorld({ level })
    w.gmail.wording = (mail) => {
      if (!w.sqlite.prepare('SELECT 1 FROM home_looks').get())
        w.db.tx((sqlite) =>
          beginLook(
            sqlite,
            { runId: 'r', agentId: 'builder', kind: 'look', sources: ['mail'] },
            { timezone: 'UTC', usdPerDay: 1 },
            AT,
          ),
        )
      return wordsOfGmail(mail)
    }
    await w.find()
    const step = w.trash(1)
    if (level === 'ask') {
      await w.card()
      await w.press('once')
    }
    await step
    expect([w.confirms(), w.gmail.trashed]).toEqual([[], []])
    expect(bySide(w)).toEqual(level === 'ask' ? ['score'] : [])
    expect(w.results.get('r:2:1')!.text).toContain('Nobody is here to answer')
    expect(rows(w.db, 'SELECT count(*) AS n FROM home_looks')).toEqual([{ n: 1 }])
  }
})
