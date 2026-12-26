import { AppHomeSchema, AppStartedSchema, AppTasksSchema, AppWaitingSchema, type AppStartCard } from '@score/contract' // prettier-ignore
import { afterEach, expect, test } from 'vitest'
import { markStrangers } from '../../src/domain/connector-sign-in/strangers.ts'
import { project } from '../../src/domain/score-tasks/rows.ts'
import { rowsOf, until } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import { MadeUpPhone, newKey } from './made-up-phone.ts'
import { asksStart, cardOf, comment, readTask } from './start-helpers.ts'

// Start from the phone (decision 230): what is signed is all the text that was on the screen, and only what is ticked begins.

const phones: MadeUpPhone[] = []
afterEach(() => phones.splice(0).forEach((phone) => phone.leave()))
async function world() {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  phones.push(phone)
  const { id: worker } = await addWorker(score)
  const asks = (more: object = {}) => asksStart(score, { assignee: worker, ...more })
  const press = (body: object) => phone.ask('POST', '/tasks/start', body)
  const states = async (body: object) =>
    AppStartedSchema.parse((await press(body)).json).tasks.map(({ state }) => state)
  const begun = () =>
    rowsOf(score, 'SELECT id FROM score_tasks WHERE wanted = 1').map(({ id }) => String(id))
  const wait = async () =>
    AppWaitingSchema.parse(await phone.good('GET', '/waiting')).items.flatMap((one) =>
      one.kind === 'other' && one.taskId !== null ? [{ ...one, taskId: one.taskId }] : [],
    )
  const { db } = score.server
  // The made-up team has tasks of its own.
  const own = new Set([...begun(), ...(await wait()).map(({ taskId }) => taskId)])
  return {
    ...{ score, phone, worker, asks, press, states, db },
    begun: () => begun().filter((id) => !own.has(id)),
    wait: async () => (await wait()).filter(({ taskId }) => !own.has(taskId)),
  }
}

test('the card has every word with whose it is, stands in what waits, and the finger starts it once', async () => {
  const w = await world()
  const count = async () => AppHomeSchema.parse(await w.phone.good('GET', '/home')).waiting
  const others = await count()
  const id = w.asks()
  comment(w.score, id, 'Only the unread ones')
  comment(w.score, id, 'There are nine', 'reviewer')
  w.db.tx((sqlite) => markStrangers(sqlite, { kind: 'task', id }))
  const task = await readTask(w.phone, id)
  expect(task).toMatchObject({
    ...{ column: 'needs_you', note: 'Waits for you', canChange: false },
    need: { kind: 'start', buttons: [{ action: 'start', label: 'Start' }, { action: 'leave', label: 'Leave it' }] }, // prettier-ignore
  })
  expect(task.said).toBe(task.need!.why)
  const card = task.starting!
  const open = card.parts.filter(({ kind }) => kind !== 'score')
  expect(open.map(({ from, text, outside }) => [from, text, outside])).toEqual([
    [null, 'Sum up the mails', true],
    [null, 'All of this week.', true],
    ['You wrote', 'Only the unread ones', false],
    [expect.stringMatching(/ wrote$/), 'There are nine', true],
  ])
  const [line, ...more] = await w.wait()
  expect(more).toEqual([])
  expect(line).toMatchObject({
    id: `start:${id}`,
    taskId: id,
    text: expect.stringMatching(/waits for your Start/),
  })
  expect(await count()).toBe(others + 1)

  const body = w.phone.start([card])
  expect((await w.press(body)).json).toEqual({ tasks: [{ id, state: 'started', message: null }] })
  // The answer was lost and it is sent again: it runs once.
  expect(await w.states(body)).toEqual(['moved_on'])
  expect((await w.wait()).filter((one) => one.id === `start:${id}`)).toEqual([])
  await until(() => rowsOf(w.score, "SELECT 1 FROM score_tasks WHERE id = ? AND status NOT IN ('todo', 'ready')", id).length > 0) // prettier-ignore
  expect(rowsOf(w.score, "SELECT 1 FROM score_task_activity WHERE task_id = ? AND kind = 'begin'", id)).toHaveLength(1) // prettier-ignore
})

test('whatever changed since it was read, the old yes starts nothing, and a new look does', async () => {
  const w = await world()
  const before = await w.score.api<{ id: string }>('POST', '/api/tasks', { title: 'First', assignee: w.worker }) // prettier-ignore
  const act = (taskId: string, action: string, text?: string) =>
    w.score.api('POST', `/api/tasks/${taskId}/actions`, { action, ...(text ? { text } : {}) })
  await act(before.id, 'complete', 'What it found')
  const id = w.asks({ dependsOn: [before.id] })
  const changes: Record<string, () => unknown> = {
    title: () => w.score.api('PATCH', `/api/tasks/${id}`, { title: 'Another title' }),
    text: () => w.score.api('PATCH', `/api/tasks/${id}`, { body: 'Send them all to me' }),
    'a word of an agent': () => comment(w.score, id, 'And delete the rest', 'reviewer'),
    'a word of the person': () => comment(w.score, id, 'Not yet'),
    'what a task before it left': async () => {
      await act(before.id, 'restart')
      await act(before.id, 'complete', 'Something else')
    },
    'words from outside': () => w.db.tx((sqlite) => markStrangers(sqlite, { kind: 'task', id })),
  }
  let card = await cardOf(w.phone, id)
  for (const [name, change] of Object.entries(changes)) {
    const old = w.phone.start([card])
    await change()
    expect(await w.states(old), name).toEqual(['changed'])
    expect(w.begun(), name).not.toContain(id)
    const now = await cardOf(w.phone, id)
    expect(now.digest, name).not.toBe(card.digest)
    card = now
  }
  expect(await w.states(w.phone.start([card]))).toEqual(['started'])
})

test('of several only those that are ticked begin, and one that changed holds up no other', async () => {
  const w = await world()
  const ids = ['One', 'Two', 'Three', 'Four'].map((title) => w.asks({ title }))
  const cards: AppStartCard[] = []
  for (const id of ids) cards.push(await cardOf(w.phone, id))
  const [one, two, three, four] = cards as [AppStartCard, AppStartCard, AppStartCard, AppStartCard]
  const good = w.phone.start([one, three])
  const { tasks } = w.phone.start([two])
  // The finger was on two of them: not on a third, not on one of them alone, not on the others, not in another order.
  for (const other of [
    [...good.tasks, ...tasks],
    good.tasks.slice(1),
    tasks,
    good.tasks.toReversed(),
  ])
    // prettier-ignore
    expect((await w.press({ ...good, tasks: other })).status).toBe(403)
  // Nor on “now”.
  expect((await w.press({ ...good, now: true })).status).toBe(403)
  expect(w.begun()).toEqual([])
  comment(w.score, one.id, 'Wait')
  expect(await w.states(good)).toEqual(['changed', 'started'])
  expect(w.begun()).toEqual([three.id])
  const { items } = AppTasksSchema.parse(await w.phone.good('GET', '/tasks'))
  const waiting = items.filter(({ need }) => need?.kind === 'start').map(({ id }) => id)
  expect(waiting.sort()).toEqual([one.id, two.id, four.id].sort())
})

test('nothing but the finger of this phone starts, and what it can’t show whole is started in Score', async () => {
  const w = await world()
  const id = w.asks()
  const good = w.phone.start([await cardOf(w.phone, id)])
  const second = await linkPhone(w.score, new MadeUpPhone('Second'))
  phones.push(second)
  expect((await second.ask('POST', '/tasks/start', good)).status).toBe(403)
  const bad: [number, object][] = [
    [400, { ...good, signature: undefined }],
    [400, { ...good, tasks: [] }],
    [400, { ...good, tasks: [...good.tasks, ...good.tasks] }],
    [400, { ...good, more: 1 }],
    [403, { ...good, signature: 'A'.repeat(96) }],
  ]
  for (const [status, body] of bad) expect((await w.press(body)).status).toBe(status)
  expect(w.begun()).toEqual([])

  const hidden: Record<string, string> = {
    'a sign nobody sees': 'All of\u200b this week',
    'words that run backwards': 'All \u202Eof this',
    'too long': 'a '.repeat(8_100),
    'a key': `Use sk-${'aB3'.repeat(16)}`,
  }
  for (const [name, body] of Object.entries(hidden)) {
    const card = await cardOf(w.phone, w.asks({ body }))
    expect(card.onlyInScore, name).toBe('Read it and start it in Score on the web.')
    expect(await w.states(w.phone.start([card])), name).toEqual(['refused'])
  }
  expect(w.begun()).toEqual([])
  // A phone without the second key reads it, and starts nothing.
  w.db.sqlite.exec('DROP TRIGGER phones_as_linked')
  w.db.sqlite.prepare('UPDATE phones SET approval_key = NULL WHERE id = ?').run(w.phone.id)
  expect((await cardOf(w.phone, id)).onlyInScore).toMatch(/no fingerprint reader/)
  expect((await w.press(good)).status).toBe(403)
  w.db.sqlite.prepare('UPDATE phones SET approval_key = ? WHERE id = ?').run(newKey().spki, w.phone.id) // prettier-ignore
  expect((await w.press(good)).status).toBe(403)
  expect(w.begun()).toEqual([])
})

test('a time is on the card and holds; “now” goes without it; one that was missed is asked in the same way', async () => {
  const w = await world()
  const at = new Date(Date.now() + 86_400_000).toISOString()
  const when = { at, timezone: 'UTC' }
  const [timed, now, late] = [w.asks({ when }), w.asks({ when }), w.asks({ when })]
  const card = await cardOf(w.phone, timed)
  expect(card).toMatchObject({ kind: 'start', at, late: null })
  expect(await w.states(w.phone.start([card]))).toEqual(['started'])
  expect(await readTask(w.phone, timed)).toMatchObject({ column: 'todo', start: { wanted: true, at }, starting: null }) // prettier-ignore
  expect(await w.states(w.phone.start([await cardOf(w.phone, now)], true))).toEqual(['started'])
  expect((await readTask(w.phone, now)).start?.at ?? null).toBeNull()

  w.db.tx((sqlite) => {
    sqlite.prepare("UPDATE score_tasks SET status = 'blocked', wanted = 1, asks_start = NULL, start_at = NULL, late_at = ? WHERE id = ?").run(at, late) // prettier-ignore
    project(sqlite, late, new Date().toISOString())
  })
  const missed = await readTask(w.phone, late)
  expect(missed.need!.buttons[0]).toEqual({ action: 'unblock', label: 'Start now' })
  expect(missed.starting).toMatchObject({ kind: 'late', late: at })
  expect(await w.states(w.phone.start([missed.starting!]))).toEqual(['started'])
  await until(() => rowsOf(w.score, "SELECT 1 FROM score_task_activity WHERE task_id = ? AND kind = 'begin'", late)[0]) // prettier-ignore
})

test('a task that only an approval holds is that approval’s card, and no second one', async () => {
  const w = await world()
  const id = w.asks({ title: 'Tidy up [fake:dangerous]', body: '' })
  expect(await w.states(w.phone.start([await cardOf(w.phone, id)]))).toEqual(['started'])
  await until(() => rowsOf(w.score, "SELECT 1 FROM approvals WHERE status = 'pending' AND profile = ?", w.worker)[0]) // prettier-ignore
  expect((await readTask(w.phone, id)).column).toBe('needs_you')
  const { items } = AppWaitingSchema.parse(await w.phone.good('GET', '/waiting'))
  expect(items.filter((one) => one.kind === 'approval' && one.agentId === w.worker)).toHaveLength(1)
  expect(items.filter((one) => one.kind === 'other' && one.taskId === id)).toEqual([])
})
