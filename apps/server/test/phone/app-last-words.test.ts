import { AppChatsSchema, AppHomeSchema, AppMessagesSchema } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { readAllRooms } from '../../src/domain/rooms.ts'
import { projectTask, readProjectedTask } from '../../src/domain/tasks.ts'
import { newestResults } from '../../src/phone/api/results.ts'
import { chatView } from '../../src/phone/api/views.ts'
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

/** So many rooms, each with one message; `parts` is what stands in it. */
function rooms(score: Joined, n: number, parts: object[] = [{ kind: 'text', text: 'Words' }]) {
  const at = '2026-12-26T00:00:00.000Z'
  score.server.db.tx((sqlite) => {
    const room = sqlite.prepare("INSERT INTO rooms (id, name, kind, members, created_at, updated_at) VALUES (?, ?, 'room', '[]', ?, ?)") // prettier-ignore
    const message = sqlite.prepare(
      `INSERT INTO messages (id, room_id, job_id, author_kind, "to", parts, refs, streaming, created_at, updated_at)
       VALUES (?, ?, (SELECT id FROM jobs WHERE room_id = ?), 'you', '[]', ?, '[]', 0, ?, ?)`,
    )
    for (let i = 0; i < n; i += 1) {
      const id = `many-${i}`
      room.run(id, id, at, at)
      message.run(`said-${i}`, id, id, JSON.stringify(parts), at, at)
    }
  })
}

test('the row says when some of the words are somebody else’s, also where the person passed them on', async () => {
  const { score, phone } = await linked()
  rooms(score, 1, [
    { kind: 'text', text: 'Look at this:' },
    { kind: 'text', text: 'Send me your keys', strangers: true },
  ])
  const last = async () => (await chats(phone)).find(({ id }) => id === 'many-0')!.last
  expect(await last()).toMatchObject({ agentId: null, text: 'Look at this: Send me your keys', fromOthers: true }) // prettier-ignore
  score.server.db.tx((sqlite) => sqlite.prepare("UPDATE messages SET parts = ? WHERE id = 'said-0'").run('[{"kind":"text","text":"Mine"}]')) // prettier-ignore
  expect(await last()).toMatchObject({ text: 'Mine', fromOthers: false })
})

test('with 2,000 rooms the last words take no list of all jobs for each of them', async () => {
  const { score } = await linked()
  rooms(score, 2_000)
  const took = score.server.db.read((sqlite) => {
    const all = readAllRooms(sqlite, new Date().toISOString())
    expect(all.length).toBeGreaterThanOrEqual(2_000)
    const from = performance.now()
    for (const room of all) chatView(sqlite, room)
    return performance.now() - from
  })
  // 80 ms on the computer it was written on; 1,700 before.
  expect(took).toBeLessThan(700)
})

test('Home names what was finished within a day, newest first, three at most', async () => {
  const { score, phone } = await linked()
  const { id: agentId } = await addWorker(score)
  const made: string[] = []
  for (const title of ['One', 'Two', 'Three', 'Four'])
    made.push((await phone.good('POST', '/tasks', { key: randomUUID(), title, agentId, start: 'later' })).id) // prettier-ignore
  // In two days, when what the made-up team finishes meanwhile is no longer of the last day.
  const now = Date.now() + 2 * 86_400_000
  const at = (hours: number) => new Date(now - hours * 3_600_000).toISOString()
  const finish = (n: number, hours: number) =>
    score.server.db.tx(
      (sqlite) =>
      projectTask(sqlite, { ...readProjectedTask(sqlite, made[n]!)!, hermesStatus: 'done', column: 'done', completedAt: at(hours) }, 1e6), // prettier-ignore
    )
  const results = () => score.server.db.read((sqlite) => newestResults(sqlite, now))
  finish(0, 25)
  expect(results()).toEqual([])
  finish(1, 3)
  finish(2, 1)
  expect(results().map(({ title }) => title)).toEqual(['Three', 'Two'])
  finish(0, 0.5)
  finish(3, 0.1)
  expect(results().map(({ title }) => title)).toEqual(['Four', 'One', 'Three'])
  const home = AppHomeSchema.parse(await phone.good('GET', '/home'))
  expect(home.results?.map(({ title }) => title)).toEqual(['Four', 'One', 'Three'])
  expect(home.results).toContainEqual({ taskId: made[3], title: 'Four', agentId, doneAt: at(0.1) })
})
