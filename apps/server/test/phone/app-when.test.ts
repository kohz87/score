import { AppTaskDetailSchema, AppTasksSchema } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { rowsOf, until } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'

// When a task from the phone starts (decision 229): one function with the page's route, so the same is refused.

const phones: MadeUpPhone[] = []
afterEach(() => phones.splice(0).forEach((phone) => phone.leave()))
async function world() {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  phones.push(phone)
  const { id: agentId } = await addWorker(score)
  const body = (more: object) => ({ key: randomUUID(), title: 'Later on', agentId, ...more })
  const make = (more: object) => phone.good('POST', '/tasks', body(more))
  const read = async (id: string) =>
    AppTaskDetailSchema.parse(await phone.good('GET', `/tasks/${id}`))
  return { score, phone, agentId, body, make, read }
}
const soon = () => new Date(Date.now() + 3 * 3_600_000).toISOString()

test('a time and the tasks before it are kept, and stand on the task as on the page', async () => {
  const { score, phone, agentId, make, read } = await world()
  const at = soon()
  const first = await make({ start: 'later' })
  const second = await make({ when: { kind: 'wait', at, timezone: 'Asia/Singapore', after: [first.id], rule: 'ended' } }) // prettier-ignore
  const task = await read(second.id)
  expect(task.column).toBe('todo')
  expect(task.start).toMatchObject({
    ...{ wanted: true, at, timezone: 'Asia/Singapore', by: 'you', rule: 'ended', late: null },
    after: [{ id: first.id, state: 'idle' }],
  })
  const page = await score.api<{ start: unknown }>('GET', `/api/tasks/${second.id}`)
  expect(task.start).toEqual(page.start)
  const { items } = AppTasksSchema.parse(await phone.good('GET', '/tasks'))
  expect(items.find(({ id }) => id === second.id)!.start).toEqual(task.start)
  expect(rowsOf(score, 'SELECT 1 FROM message_runs WHERE chain_id IN (SELECT message_id FROM score_tasks WHERE id = ?)', second.id)).toEqual([]) // prettier-ignore
  // Put aside by a pause it keeps its time, and says that it doesn't start at it.
  await score.api('POST', `/api/agents/${agentId}/pause`, {})
  await until(() => rowsOf(score, "SELECT 1 FROM score_tasks WHERE id = ? AND status = 'scheduled'", second.id)[0]) // prettier-ignore
  expect(await read(second.id)).toMatchObject({ column: 'todo', note: 'Paused', start: { at } })
})

test('“now” starts it, “myself” leaves it, and the same request twice makes one task', async () => {
  const { score, phone, body, make } = await world()
  const own = await make({ when: { kind: 'myself' } })
  const asked = body({ when: { kind: 'now' } })
  const [one, two] = await Promise.all([phone.good('POST', '/tasks', asked), phone.good('POST', '/tasks', asked)]) // prettier-ignore
  expect(one.id).toBe(two.id)
  const wanted = (id: string) => rowsOf(score, 'SELECT wanted FROM score_tasks WHERE id = ?', id)[0]!['wanted'] // prettier-ignore
  expect([wanted(own.id), wanted(one.id)]).toEqual([0, 1])
  await until(() => rowsOf(score, "SELECT 1 FROM score_tasks WHERE id = ? AND status IN ('review', 'blocked', 'done')", one.id).length > 0) // prettier-ignore
})

test('what the page refuses the phone is refused too, in the same words', async () => {
  const { score, phone, body, agentId } = await world()
  const count = () => rowsOf(score, "SELECT 1 FROM score_tasks WHERE title = 'Later on'").length
  const wrong: Record<string, object> = {
    'no time and no task': { when: { kind: 'wait' } },
    'not a time': { when: { kind: 'wait', at: 'tomorrow' } },
    'a time that is over': { when: { kind: 'wait', at: '2020-01-01T00:00:00.000Z', timezone: 'UTC' } }, // prettier-ignore
    'no such zone': { when: { kind: 'wait', at: soon(), timezone: 'Mars/Base' } },
    'a task that isn’t there': { when: { kind: 'wait', after: ['st_nothing'] } },
    'the same task twice': { when: { kind: 'wait', after: ['a', 'a'] } },
    'a field nobody knows': { when: { kind: 'now', please: true } },
  }
  for (const [name, more] of Object.entries(wrong)) {
    const answer = await phone.ask('POST', '/tasks', body(more))
    const page = await score.request('POST', '/api/tasks', { title: 'Later on', assignee: agentId, ...more }, randomUUID()) // prettier-ignore
    expect(answer.status, name).toBeGreaterThanOrEqual(400)
    expect(answer.status, name).toBeLessThan(500)
    expect(page.statusCode, name).toBeGreaterThanOrEqual(400)
    // Where Score's rules refuse it, and not only its form, both say the same.
    if (answer.status !== 400) expect(answer.json.error.message, name).toBe(page.json().error.message) // prettier-ignore
  }
  // Said twice when it starts, or not at all.
  for (const more of [{ start: 'now', when: { kind: 'now' } }, {}])
    expect((await phone.ask('POST', '/tasks', body(more))).status).toBe(400)
  expect(count()).toBe(0)
})
