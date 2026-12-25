import { AppChatsSchema, AppHomeSchema, AppMessagesSchema } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { projectTask, readProjectedTask } from '../../src/domain/tasks.ts'
import { newestResults } from '../../src/phone/api/results.ts'
import { addAgent, REPLY, rowsOf, until, type Joined } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'

// What the lists of the app say in one line (part A2): the last words of a chat, and what was finished. Both are read from what the
// phone may read anyway.

const phones: MadeUpPhone[] = []
afterEach(() => phones.splice(0).forEach((phone) => phone.leave()))
async function linked() {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  phones.push(phone)
  return { score, phone }
}
const chats = async (phone: MadeUpPhone) =>
  AppChatsSchema.parse(await phone.good('GET', '/chats')).items
const quiet = (score: Joined, chatId: string) =>
  until(() => rowsOf(score, "SELECT 1 FROM message_runs WHERE room_id = ? AND state != 'completed'", chatId).length === 0) // prettier-ignore

test('a chat’s row has its last words: none, the person’s, the agent’s, and never those of a deleted message', async () => {
  const { score, phone } = await linked()
  await addAgent(score)
  const now = async () => (await chats(phone)).find(({ agentId }) => agentId === 'helper')!
  const { id, last } = await now()
  expect(last).toBeNull()
  const path = `/chats/${id}/messages`
  await phone.good('POST', path, { key: randomUUID(), text: 'One\n\n  two   ' + 'é😀'.repeat(200) })
  await quiet(score, id)
  expect((await now()).last).toMatchObject({ agentId: 'helper', text: REPLY })
  const { items } = AppMessagesSchema.parse(await phone.good('GET', path))
  const [answer, own] = items
  await score.api('DELETE', `/api/rooms/${id}/messages/${answer!.id}`)
  const mine = (await now()).last!
  expect(mine).toMatchObject({ agentId: null, at: own!.at })
  expect(mine.text).toMatch(/^One two é😀.*…$/u)
  expect(mine.text.length).toBeLessThanOrEqual(160)
  await score.api('DELETE', `/api/rooms/${id}/messages/${own!.id}`)
  expect((await now()).last).toBeNull()
})

test('each row says nothing that its chat doesn’t say too', async () => {
  const { phone } = await linked()
  const rows = (await chats(phone)).filter(({ last }) => last)
  expect(rows.length).toBeGreaterThan(1)
  for (const { id, last } of rows) {
    const { items } = AppMessagesSchema.parse(await phone.good('GET', `/chats/${id}/messages?limit=5`)) // prettier-ignore
    const said = items
      .filter(({ agentId, at }) => agentId === last!.agentId && at === last!.at)
      .flatMap(({ parts }) =>
        parts.map((part) => ('text' in part ? part.text : 'name' in part ? part.name : '')),
      ) // prettier-ignore
      .join(' ')
      .replace(/\s+/g, ' ')
    expect(said).toContain(last!.text.replace(/…$/, ''))
  }
})

test('Home names what was finished within a day, newest first, three at most', async () => {
  const { score, phone } = await linked()
  const { id: agentId } = await addWorker(score)
  const made: string[] = []
  for (const title of ['One', 'Two', 'Three', 'Four'])
    made.push((await phone.good('POST', '/tasks', { key: randomUUID(), title, agentId, start: 'later' })).id) // prettier-ignore
  const now = Date.now()
  const at = (hours: number) => new Date(now - hours * 3_600_000).toISOString()
  const finish = (n: number, hours: number) =>
    score.server.db.tx(
      (sqlite) =>
      projectTask(sqlite, { ...readProjectedTask(sqlite, made[n]!)!, hermesStatus: 'done', column: 'done', completedAt: at(hours) }, 1e6), // prettier-ignore
    )
  const mine = () =>
    score.server.db.read((sqlite) => newestResults(sqlite, now)).filter(({ taskId }) => made.includes(taskId)) // prettier-ignore
  finish(0, 25)
  expect(mine()).toEqual([])
  finish(1, 3)
  finish(2, 1)
  expect(mine().map(({ title }) => title)).toEqual(['Three', 'Two'])
  finish(0, 0.5)
  finish(3, 0.1)
  expect(mine().map(({ title }) => title)).toEqual(['Four', 'One', 'Three'])
  const home = AppHomeSchema.parse(await phone.good('GET', '/home'))
  expect(home.results).toHaveLength(3)
  expect(home.results).toContainEqual({ taskId: made[3], title: 'Four', agentId, doneAt: at(0.1) })
})
