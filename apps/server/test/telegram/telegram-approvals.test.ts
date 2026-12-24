import { expect, test } from 'vitest'
import { setRule } from '../../src/domain/main-agent/rules.ts'
import { RULE_IS_NEVER } from '../../src/telegram/approval-text.ts'
import { DECIDED } from '../../src/telegram/press.ts'
import { PASSWORD, rowsOf, start, until, type Joined } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { approvals, connect, link, ME, ROOT, said, setting, there } from './telegram-helpers.ts'

/** Linked, with a worker's chat picked; `on`: approvals are answered there. */
async function withWorker(on: boolean): Promise<Joined> {
  const joined = await start()
  const { id } = await addWorker(joined)
  await connect(joined)
  await joined.api('GET', '/api/rooms')
  await link(joined)
  const { chats } = await setting(joined)
  await joined.api('PUT', ROOT, { roomId: chats.find(({ name }) => name === `The ${id}`)!.roomId })
  if (on) await joined.api('PUT', `${ROOT}/approvals`, { on, password: PASSWORD })
  return joined
}
const ask = (joined: Joined) => there(joined).write(ME, 'Tidy up [fake:dangerous]')
const waits = (joined: Joined) => said(joined, ({ buttons }) => buttons.length === 2)
const deliveries = (joined: Joined) => rowsOf(joined, 'SELECT choice FROM approval_deliveries')

test('without the switch only a line says that something waits, and nothing of the call', async () => {
  const joined = await withWorker(false)
  ask(joined)
  const line = await said(joined, ({ text }) => text.includes('waits for your approval'))
  expect(line.buttons).toEqual([])
  expect(line.text).not.toContain('rm -rf')
  expect(rowsOf(joined, 'SELECT * FROM telegram_buttons')).toEqual([])
})

test('the switch takes the password, and shows the whole call with Approve and Don’t', async () => {
  const joined = await withWorker(false)
  for (const body of [{ on: true }, { on: true, password: 'wrong' }]) {
    const { statusCode } = await joined.request('PUT', `${ROOT}/approvals`, body)
    expect(statusCode).toBeGreaterThanOrEqual(400)
  }
  expect((await setting(joined)).approvals).toBe(false)
  await joined.api('PUT', `${ROOT}/approvals`, { on: true, password: PASSWORD })
  ask(joined)
  const card = await waits(joined)
  // An agent's own chat has the agent's name.
  expect(card.text.split('\n')[0]).toMatch(/^The \S+ needs you in its own chat · Command$/)
  expect(card.pre).toBe('rm -rf build')
  expect(card.buttons.map(({ text }) => text)).toEqual(['Approve', 'Don’t'])
  for (const { data } of card.buttons) expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64)

  const calls: string[] = []
  there(joined).before = ({ method, params }) => {
    if (/^(?:edit|send)Message/.test(method)) calls.push(`${method}: ${String(params['text'])}`)
    return undefined
  }
  there(joined).press(ME, card.id, card.buttons[0]!.data)
  there(joined).press(ME, card.id, card.buttons[0]!.data)
  there(joined).press(ME, card.id, card.buttons[1]!.data)
  await until(() => there(joined).pressesAnswered.length === 3)
  expect(there(joined).pressesAnswered).toEqual(['You allowed this.', DECIDED, DECIDED])
  expect(deliveries(joined)).toEqual([{ choice: 'once' }])
  const after = await said(joined, ({ id, edited }) => id === card.id && edited)
  expect(after.text).toContain('You allowed this.')
  expect(after.buttons).toEqual([])
  await said(joined, ({ text }) => text.includes('The command ran'))
  // How it was decided is read before what came of it.
  expect(calls[0]).toMatch(/^editMessageText: .*You allowed this\.$/)
}, 30_000)

test('decided in Score, the message says so, and its old button changes nothing', async () => {
  const joined = await withWorker(true)
  ask(joined)
  const card = { ...(await waits(joined)) }
  // Fake mode's own team may wait for something too.
  const [row] = rowsOf(joined, "SELECT origin FROM telegram_outbox WHERE kind = 'card'")
  const id = String(row!['origin']).slice('approval:'.length)
  await joined.api('POST', `/api/approvals/${id}/decision`, { choice: 'deny' })
  const after = await said(joined, ({ id: there_, edited }) => there_ === card.id && edited)
  expect(after.text).toContain('You didn’t allow this.')
  there(joined).press(ME, card.id, card.buttons[0]!.data)
  await until(() => there(joined).pressesAnswered.length === 1)
  expect(there(joined).pressesAnswered).toEqual([DECIDED])
  expect(deliveries(joined)).toEqual([{ choice: 'deny' }])
}, 30_000)

test('after the switch is off, or the question is another one, a button decides nothing', async () => {
  const joined = await withWorker(true)
  ask(joined)
  const card = await waits(joined)
  await joined.api('PUT', `${ROOT}/approvals`, { on: false })
  there(joined).press(ME, card.id, card.buttons[0]!.data)
  await until(() => there(joined).pressesAnswered.length === 1)
  expect(there(joined).pressesAnswered[0]).toContain('is off')
  await joined.api('PUT', `${ROOT}/approvals`, { on: true, password: PASSWORD })
  joined.server.db.tx((sqlite) =>
    sqlite.prepare("UPDATE telegram_buttons SET digest = 'of another question'").run(),
  )
  there(joined).press(ME, card.id, card.buttons[0]!.data)
  await until(() => there(joined).pressesAnswered.length === 2)
  expect(there(joined).pressesAnswered[1]).toContain('The question has changed')
  expect(deliveries(joined)).toEqual([])
}, 30_000)

test.each([true, false])(
  'NEW U5-1z: with its rule on Never by now, Approve on the phone runs nothing and nobody says it was allowed (Score had heard of the change: %s)',
  async (heard) => {
    const joined = await withWorker(true)
    const [worker] = rowsOf(joined, "SELECT id FROM agent_profiles WHERE id LIKE 'worker-%'")
    const agentId = String(worker!['id'])
    await joined.api('PUT', '/api/home/main', { agentId })
    ask(joined)
    const card = { ...(await waits(joined)) }
    const change = { agentId, kind: 'draft', rule: 'never' } as const
    if (heard) await joined.api('PUT', '/api/home/rules', change)
    // As in the moment when the press crosses the change.
    else
      joined.server.db.tx(
        (sqlite) => void setRule(sqlite, { ...change, verified: false }, new Date().toISOString()),
      )
    if (heard) await said(joined, ({ id, edited }) => id === card.id && edited)
    there(joined).press(ME, card.id, card.buttons[0]!.data)
    await until(() => there(joined).pressesAnswered.length === 1)
    expect(there(joined).pressesAnswered).toEqual([RULE_IS_NEVER])
    const after = await said(joined, ({ id, edited }) => id === card.id && edited)
    expect(after.text).toContain(RULE_IS_NEVER)
    expect(after.buttons).toEqual([])
    const [approval] = await approvals(joined)
    expect(approval).toMatchObject({ closedReason: 'rule_never', decision: null })
    expect(
      rowsOf(
        joined,
        `SELECT 1 FROM score_tool_runs t JOIN runs r ON r.id = t.run_id WHERE r.profile = '${agentId}'`,
      ),
    ).toEqual([])
    expect(
      there(joined)
        .sent.map(({ text }) => text)
        .join('\n'),
    ).not.toContain('You allowed')
  },
  30_000,
)
