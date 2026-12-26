import { afterEach, beforeEach, expect, test } from 'vitest'
import { ownWorkApp, type OwnWorkApp } from './own-work-helpers.ts'

// Decision 229 on the routes: `when` at New task and at an edit, the check of what the person read, and Start now.

let w: OwnWorkApp
beforeEach(async () => {
  w = await ownWorkApp()
})
afterEach(async () => {
  await w.close()
})

const at = '2099-01-05T09:00:00.000Z'
const soon = () => new Date(Date.now() + 3_600_000).toISOString()
const make = async (over: object, key?: string) =>
  w.post('/api/tasks', { title: 'Look', assignee: 'builder', ...over }, key)
const count = () => Number(w.rows('SELECT count(*) AS n FROM score_tasks')[0]!['n'])

test('New task says when it starts, once and not twice', async () => {
  expect((await make({ when: { kind: 'now' } })).json().hermesStatus).toBe('ready')
  expect((await make({ when: { kind: 'myself' } })).json()).toMatchObject({
    ...{ hermesStatus: 'todo', start: { wanted: false, at: null } },
  })
  const time = soon()
  const when = { kind: 'wait', at: time, timezone: 'Europe/Berlin' }
  const [first, again] = [await make({ when }, 'same'), await make({ when }, 'same')]
  expect(first.json()).toMatchObject({
    ...{ hermesStatus: 'todo', start: { wanted: true, at: time, timezone: 'Europe/Berlin' } },
  })
  expect(again.json().id).toBe(first.json().id)
  const before = count()
  for (const bad of [
    { when, start: 'now' },
    { when, dependsOn: [first.json().id] },
    { when: { kind: 'wait' } },
    { when: { kind: 'wait', at } },
    { when: { kind: 'wait', at: '2020-01-01T00:00:00.000Z' } },
    { when: { kind: 'wait', after: ['a', 'a'] } },
    { when: { kind: 'wait', after: Array.from({ length: 21 }, (_, n) => `st_${n}`) } },
    { when: { kind: 'now', at: time } },
  ])
    expect([(await make(bad)).statusCode, bad]).toEqual([400, bad])
  expect(count()).toBe(before)
})

test('an edit says what the person had read, and Start now is one start', async () => {
  const task = (await make({ when: { kind: 'wait', at: soon() } })).json()
  const url = `/api/tasks/${task.id}`
  const edit = (change: object) => w.send('PATCH', url, change)
  expect((await edit({ seen: task.updatedAt })).statusCode).toBe(400)
  expect((await edit({ title: 'Look again', seen: task.updatedAt })).statusCode).toBe(200)
  const late = await edit({ when: { kind: 'myself' }, seen: task.updatedAt })
  expect([late.statusCode, late.json().error.code]).toEqual([409, 'task_changed'])
  expect((await w.get(url)).json().start.wanted).toBe(true)
  for (let press = 0; press < 2; press += 1) {
    const started = await w.post(`${url}/actions`, { action: 'start_now' })
    expect(started.json()).toMatchObject({ action: 'start_now', hermesStatus: 'ready' })
  }
  const said = (await w.get(url)).json().activity.map((one: { text: string }) => one.text)
  expect(said.filter((text: string) => text.startsWith('Started'))).toHaveLength(1)
})

test('U5-6r: the details have all that its agent will be told, until it is started', async () => {
  const { id } = (await make({ body: 'All of it.', when: { kind: 'myself' } })).json()
  const url = `/api/tasks/${id}`
  await w.post(`${url}/actions`, { action: 'comment', text: 'And quickly.' })
  const read = (await w.get(url)).json()
  const parts = read.opening.map((one: { kind: string; lead: string; text: string }) => [one.kind, one.lead + one.text]) // prettier-ignore
  expect(parts.slice(0, 3)).toEqual([
    ['title', 'Look'],
    ['text', 'All of it.'],
    ['comment', 'The person wrote on the task:\n\nAnd quickly.'],
  ])
  expect(parts.at(-1)).toEqual(['score', expect.stringMatching(/^This is task T-\d+\./)])
  expect(read.opening.some((one: { outside: boolean }) => one.outside)).toBe(false)
  await w.post(`${url}/actions`, { action: 'complete' })
  expect((await w.get(url)).json()).not.toHaveProperty('opening')
})
