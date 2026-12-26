import { expect, test } from 'vitest'
import { answeredOf, forgetAnswered } from '../../src/domain/mcp-servers/answered.ts'
import type { SentThere } from '../../src/fake/connector-services.ts'
import { wordsOfGmail } from '../../src/fake/connector-gmail.ts'
import { all, asksWorld, ONCE, type AsksWorld } from './asks-helpers.ts'
import { engineSuite } from './engine-helpers.ts'

// "Next time, my Allow in Score answers this same question" (decision 228), over the real gate, client and outbox.
engineSuite()

const bySide = (w: AsksWorld) => w.asked().map(({ list }) => list!.asks)
/** A list that the person allows on both cards, and answers for good on Gmail's. */
async function teach(w: AsksWorld, ...mails: number[]) {
  await w.find()
  const step = w.trash(...mails)
  await w.press('once', { ticked: all(await w.card()) })
  await w.pressGmail(true)
  await step
}
/** Allows Score's card; how many cards there were for it in the end, the rest refused. */
async function cardsFor(w: AsksWorld, mail: number): Promise<number> {
  const before = w.asked().length
  let over = false
  const step = w.trash(mail).finally(() => (over = true))
  await w.card()
  await w.press('once')
  while (!over) {
    if (w.asked().some(({ status }) => status === 'pending')) await w.press('deny')
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
  await step
  return w.asked().length - before
}
/** Gmail takes no "no": it asks the same again. */
function takesNoNo(w: AsksWorld) {
  const { gmail } = w
  const answer = gmail.answer.bind(gmail)
  gmail.answer = (sent: SentThere) => {
    const body = sent.body.includes('"decline"') ? JSON.parse(sent.body) : null
    if (!body?.params?.inputResponses) return answer(sent)
    delete body.params.inputResponses
    return answer({ ...sent, body: JSON.stringify(body) })
  }
}

for (const asksBy of ['result', 'stream'] as const)
  test(`the first list takes two presses, the next one a single press (${asksBy})`, async () => {
    const w = await asksWorld({ asksBy })
    await teach(w, 1, 2, 3)
    // Three mails, one question.
    expect(w.answered()).toHaveLength(1)
    const [kept] = answeredOf(w.sqlite, 'gmail')
    expect(kept).toMatchObject({ tool: 'trash_thread', answer: 'ALLOW_ONCE' })
    expect(kept!.words[0]!.filter((piece) => typeof piece !== 'string')).toEqual([
      ...[{ open: 'what' }, { open: 'who' }],
    ])
    const step = w.trash(4, 5, 6)
    await w.press('once', { ticked: all(await w.card()) })
    expect(await step).toBe('done')
    expect(bySide(w)).toEqual(['score', 'server', 'score'])
    expect(w.gmail.trashed).toEqual(w.ids.slice(0, 6))
    expect(w.confirms().slice(3)).toMatchObject(
      Array.from({ length: 3 }, () => ({ round: 1, question_id: kept!.id })),
    )
    expect(w.errors).toEqual([])
  })

test('one word more in the question, and the person reads it', async () => {
  const w = await asksWorld()
  await teach(w, 1)
  w.gmail.wording = (mail) => `${wordsOfGmail(mail)} It is deleted for good.`
  expect(await cardsFor(w, 2)).toBe(2)
  expect(w.gmail.trashed).toEqual([w.ids[0]])
})

test('a no, or a line left out, on Gmail’s card stays one when it asks again in the words that were answered', async () => {
  for (const answer of ['no', 'left out'] as const) {
    const w = await asksWorld()
    await teach(w, 15)
    const asked = new Map<string, number>()
    // First with a word more, so that the person is asked, then in the very words of the kept question.
    w.gmail.wording = (mail) => {
      asked.set(mail.id, (asked.get(mail.id) ?? 0) + 1)
      return wordsOfGmail(mail) + (asked.get(mail.id) === 1 ? ' Now.' : '')
    }
    takesNoNo(w)
    const step = w.trash(1, 2)
    await w.press('once', { ticked: all(await w.card()) })
    const theirs = await w.card()
    expect(theirs.list!.asks).toBe('server')
    if (answer === 'no') await w.press('deny')
    else await w.press('once', { ticked: [2], answer: ONCE })
    // It comes to the person again, and no press answers it.
    const again = await w.card()
    expect(again.list!.asks).toBe('server')
    expect(asked.get(w.ids[0]!)).toBe(2)
    expect(w.gmail.trashed).not.toContain(w.ids[0])
    w.stop.abort()
    await step
    expect(w.gmail.trashed).not.toContain(w.ids[0])
    expect(w.errors).toEqual([])
  }
})

test('after a question that Score declined itself, the next one is no first question', async () => {
  const w = await asksWorld()
  await teach(w, 15)
  let asked = 0
  // Nothing to read in the first.
  w.gmail.wording = (mail) => ((asked += 1) === 1 ? '' : wordsOfGmail(mail))
  takesNoNo(w)
  const step = w.trash(1)
  await w.card()
  await w.press('once')
  expect((await w.card()).list!.asks).toBe('server')
  expect([asked, w.confirms().length]).toEqual([2, 1])
  w.stop.abort()
  await step
  expect(w.gmail.trashed).toEqual([w.ids[14]])
})

const sql = (statement: string) => (w: AsksWorld) => w.db.tx((sqlite) => sqlite.exec(statement))
const SIGNED_IN = `INSERT INTO connector_sign_ins (id, kind, state, issuer, token_endpoint, client_id, updated_at)
    VALUES ('gmail', 'service', 'signed_in', 'i', 't', 'c', 'now');
  INSERT INTO connector_sign_in_servers (server_id, sign_in_id) VALUES ('gmail', 'gmail');`
test.each([
  [
    ...['the person removes it', 0] as const,
    (w: AsksWorld) => {
      const { id } = answeredOf(w.sqlite, 'gmail')[0]!
      w.db.tx((sqlite) => {
        expect(forgetAnswered(sqlite, 'another', id)).toBe(false)
        expect(forgetAnswered(sqlite, 'gmail', id)).toBe(true)
        expect(forgetAnswered(sqlite, 'gmail', id)).toBe(false)
      })
    },
  ],
  ['the tool changes', 0, sql(`UPDATE mcp_server_tools SET digest = '${'a'.repeat(64)}' WHERE name = 'trash_thread'`)],
  ['another tool changes', 1, sql(`UPDATE mcp_server_tools SET digest = '${'a'.repeat(64)}' WHERE name <> 'trash_thread'`)],
  ['the address changes', 0, sql(`UPDATE mcp_servers SET url = url || '/2'`)],
  ['another token', 0, sql(`UPDATE mcp_servers SET secret_sealed = 'another'`)],
  ['another name', 1, sql(`UPDATE mcp_servers SET label = 'My mail'`)],
  ['the connector is removed', 0, sql(`UPDATE mcp_servers SET removed_at = 'now', auth = 'none', secret_sealed = NULL`)],
  ['a new sign-in', 0, sql(`${SIGNED_IN} UPDATE connector_sign_ins SET state = 'signed_in'`)],
  ['the sign-in ends', 0, sql(`${SIGNED_IN} UPDATE connector_sign_ins SET state = 'again', again_at = 'now'`)],
  ['a renewed token of the same sign-in', 1, sql(`${SIGNED_IN} UPDATE connector_sign_ins SET refresh_sealed = 'b'; UPDATE connector_sign_in_servers SET expires_at = NULL`)],
] as const)('what was answered for good, when: %s', async (_, left, change) => {
  const w = await asksWorld()
  await teach(w, 1)
  change(w)
  expect(w.answered()).toHaveLength(left)
}) // prettier-ignore

test('once it is removed, Gmail’s question comes to the person again', async () => {
  const w = await asksWorld()
  await teach(w, 1)
  expect(await cardsFor(w, 2)).toBe(1)
  w.db.tx((sqlite) => forgetAnswered(sqlite, 'gmail', String(w.answered()[0]!['id'])))
  expect(await cardsFor(w, 3)).toBe(2)
})

test('the tick stands only where a press on Score’s card came before, and only for a yes for this once', async () => {
  const free = await asksWorld({ level: 'run' })
  await free.find()
  const alone = free.trash(1)
  expect((await free.card()).list!.remember).toBeNull()
  await expect(free.answer('once', { answer: ONCE, remember: true })).rejects.toThrow()
  await free.press('deny')
  await alone

  const w = await asksWorld()
  await w.find()
  const step = w.trash(1)
  expect((await w.card()).list!.remember).toBeNull()
  await expect(w.answer('once', { remember: true })).rejects.toThrow()
  await w.press('once')
  expect((await w.card()).list!.remember).toEqual({ open: ['what', 'who'] })
  const always = { approval_choice: 'ALLOW_TOOL_ALWAYS' }
  await expect(w.answer('once', { answer: always, remember: true })).rejects.toThrow()
  expect(w.answered()).toEqual([])
  await w.pressGmail()
  await step
  expect(w.answered()).toEqual([])
})
