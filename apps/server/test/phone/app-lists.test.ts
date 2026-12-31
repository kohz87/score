import { OUTSIDE_READ, type AppApproval, type Approval } from '@score/contract'
import { afterEach, expect, test } from 'vitest'
import { commandOnPhone } from '../../src/app-phone-commands.ts'
import { approvalCard } from '../../src/phone/api/card.ts'
import { cardDigest } from '../../src/phone/proofs.ts'
import { callsOnPhone, showsAll } from '../../src/telegram/approval-text.ts'
import { rowsOf } from '../score/join-helpers.ts'
import { mailWorld } from './mail-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'

// Cards with several calls, or with what a call is about, on a linked phone (decisions 228 and 232), through the real door.

const phones: MadeUpPhone[] = []
afterEach(() => phones.splice(0).forEach((phone) => phone.leave()))
async function world(trash: 'ask' | 'run', words: string) {
  const w = await mailWorld(trash)
  phones.push(w.phone)
  await w.clean(words)
  const card = await w.card()
  const ticks = () =>
    rowsOf(w.score, `SELECT ticked FROM approval_list_calls WHERE approval_id = '${card.id}' ORDER BY n`).map((row) => row['ticked']) // prettier-ignore
  const sent = () => rowsOf(w.score, 'SELECT choice FROM approval_deliveries')
  return { ...w, mine: card, ticks, sent }
}

test('nine mails: every line is there, and the fingerprint allows those that are ticked and no other', async () => {
  const w = await world('ask', 'Clean up [fake:trash 9]')
  const { mine: card, phone, press, sent } = w
  expect(card).toMatchObject({ command: '', onlyInScore: null })
  expect(card.list).toMatchObject({ asks: 'score', server: 'Gmail', tool: 'trash_thread', yes: null }) // prettier-ignore
  expect(card.list!.calls.map(({ n, open }) => [n, open])).toEqual(
    Array.from({ length: 9 }, (_, at) => [at + 1, true]),
  )
  for (const { names, shown } of card.list!.calls) {
    expect(names[0]).toMatchObject({ what: expect.any(String), who: expect.stringMatching(/@/), when: expect.any(String) }) // prettier-ignore
    expect(shown).toContain('threadId')
  }
  expect(cardDigest(card)).toBe(card.digest)

  const ticked = [1, 2, 4, 5, 6, 7, 8, 9]
  const good = phone.approve(card, ticked)
  const without = { choice: good.choice, digest: good.digest, signature: good.signature }
  const [first, ...rest] = card.list!.calls
  const other = (over: Partial<AppApproval['list'] & object>): AppApproval => ({
    ...card,
    list: { ...card.list!, ...over },
  })
  const bad: [number, object][] = [
    // As everywhere: a yes says which calls were read.
    [400, phone.approve(card)],
    [400, without],
    [400, { ...good, ticked: [] }],
    [400, { ...good, ticked: [2, 1] }],
    [400, { ...good, ticked: [1, 1] }],
    [400, phone.approve(card, [1, 10])],
    // The finger was on other ticks.
    [403, { ...good, ticked: [...ticked, 10] }],
    [403, { ...good, ticked: [1, 2, 3, 4, 5, 6, 7, 8, 9] }],
    [403, { ...good, ticked: [1] }],
    // Or on another card.
    [409, phone.approve(other({ calls: rest }), ticked)],
    [409, phone.approve(other({ calls: [{ ...first!, names: [{ ...first!.names[0]!, what: 'Spam' }] }, ...rest] }), ticked)], // prettier-ignore
    [409, phone.approve(other({ server: 'Another' }), ticked)],
    [409, phone.approve({ ...card, title: 'Read 9 mails' }, ticked)],
  ]
  for (const [status, body] of bad) {
    const { ticked: which } = body as { ticked?: number[] }
    expect((await press(card, body)).status, `${status} ${String(which)}`).toBe(status)
    expect([sent(), new Set(w.ticks())]).toEqual([[], new Set([null])])
  }
  expect((await press(card, good)).status).toBe(202)
  expect(w.ticks()).toEqual([1, 1, 0, 1, 1, 1, 1, 1, 1])
  expect((await press(card, good)).status).toBe(409)

  // Gmail's own question could be kept from here on, so it is answered at a computer; the phone shows it whole, and may refuse.
  const theirs = await w.card(card.id)
  expect(theirs.list).toMatchObject({
    asks: 'server',
    yes: { answer: 'Allow once', sends: 'approval_choice: ALLOW_ONCE' },
  })
  expect(theirs.list!.calls.map(({ said }) => said)).toEqual(
    theirs.list!.calls.map(({ names }) => expect.stringContaining(names[0]!.what)),
  )
  expect(theirs.onlyInScore).toBe('Answer it in Score on the web.')
  const all = theirs.list!.calls.map(({ n }) => n)
  const refused = await press(theirs, phone.approve(theirs, all))
  expect([refused.status, refused.json.error.code]).toEqual([403, 'only_in_score'])
  expect(sent()).toHaveLength(1)
  expect((await press(theirs, { choice: 'refuse' })).json).toEqual({ state: 'refused' })
  await w.until(() => rowsOf(w.score, "SELECT 1 FROM runs WHERE status = 'running'").length === 0)
  expect(rowsOf(w.score, 'SELECT 1 FROM answered_questions')).toEqual([])
}, 60_000)

test('a server’s question that can only be answered for this once takes the fingerprint, over its words and the answer', async () => {
  const w = await world('run', 'Clean up [fake:trash 2]')
  const { mine: card, phone, press } = w
  expect(card).toMatchObject({ onlyInScore: null, list: { asks: 'server', server: 'Gmail' } })
  for (const { names, said } of card.list!.calls) expect(said).toContain(names[0]!.what)
  const { yes, calls } = card.list!
  for (const list of [
    { ...card.list!, yes: { ...yes!, sends: 'approval_choice: ALLOW_TOOL_ALWAYS' } },
    { ...card.list!, yes: null },
    { ...card.list!, calls: calls.map((call) => ({ ...call, said: 'May I?' })) },
  ])
    expect((await press(card, phone.approve({ ...card, list }, [1]))).status).toBe(409)
  expect((await press(card, phone.approve(card))).status).toBe(400)
  expect((await press(card, phone.approve(card, [1]))).status).toBe(202)
  const [row] = rowsOf(w.score, `SELECT answer, remember FROM approval_lists WHERE approval_id = '${card.id}'`) // prettier-ignore
  expect([JSON.parse(String(row!['answer'])), row!['remember']]).toEqual([{ approval_choice: 'ALLOW_ONCE' }, 0]) // prettier-ignore
  expect(w.ticks()).toEqual([1, 0])
}, 60_000)

test('ticks on a card without calls are refused', async () => {
  const w = await mailWorld('ask')
  phones.push(w.phone)
  await w.clean('Tidy up [fake:dangerous]')
  const card = await w.card()
  expect(card.list).toBeUndefined()
  expect((await w.press(card, w.phone.approve(card, [1]))).status).toBe(400)
  expect((await w.press(card, w.phone.approve(card))).status).toBe(202)
}, 60_000)

test('what the phone can’t show whole of a list is answered in Score', async () => {
  const w = await world('run', 'Clean up [fake:trash 2]')
  const approval = await w.score.api<Approval>('GET', `/api/approvals/${w.mine.id}`)
  const list = approval.list!
  const make = (over: object) =>
    w.score.server.db.read((sqlite) => approvalCard(sqlite, { ...approval, list: { ...list, ...over } }, true, { commandOnPhone, callsOnPhone, showsAll })).onlyInScore // prettier-ignore
  const each = (over: object) => ({ calls: list.calls.map((call) => ({ ...call, ...over })) })
  expect(make({})).toBeNull()
  const cases: Record<string, object> = {
    'a field of the list after this app': { lease: 1 },
    'a field of a call after this app': each({ lease: 1 }),
    'words of the server that were cut': each({ said: 'May I?\n[The rest was too long to show.]' }),
    'no words of the server': each({ said: null }),
    'a hidden sign in a subject': each({ names: [{ what: 'a\u200bb', who: null, when: null }] }),
    'words that run backwards': each({ said: 'Move \u202Eit' }),
    'too long to be read': each({ said: 'a '.repeat(9000) }),
    'an answer for good is offered': { remember: { open: ['what'] } },
    'more than one thing is asked': { fields: [...list.fields, ...list.fields] },
    'nothing is asked that a yes for once answers': { fields: [] },
  }
  for (const [name, over] of Object.entries(cases)) expect(make(over), name).toMatch(/in Score/)
}, 60_000)

test('words from outside had reached the work: its card says so on the phone, and that is signed too', async () => {
  // It looks through the mails before it asks, and those are words of others.
  const { mine: card, press, phone, sent } = await world('ask', 'Clean up [fake:trash 1]')
  expect(card.lines).toContain(OUTSIDE_READ)
  expect(card.onlyInScore).toBeNull()
  // A card without the line is another card.
  const without = { ...card, lines: card.lines.filter((line) => line !== OUTSIDE_READ) }
  expect((await press(card, phone.approve(without, [1]))).status).toBe(409)
  expect(sent()).toEqual([])
  expect((await press(card, phone.approve(card, [1]))).status).toBe(202)
})
