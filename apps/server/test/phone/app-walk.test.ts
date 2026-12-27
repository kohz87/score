import { AppAgentModelsSchema, AppChatsSchema, AppMessagesSchema, AppTasksSchema, AppWaitingSchema, FIRST_PHONE_SETTINGS, type AppApproval } from '@score/contract' // prettier-ignore
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { APP_ROUTES } from '../../src/phone/api/routes.ts'
import { rowsOf, say, until, type Joined } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'
import { filesIn, newNote, open, rootOf } from './note-helpers.ts'
import { asksStart, cardOf } from './start-helpers.ts'

// Invariant A0-10 for every route that changes something: the person removes the phone at any moment after its request was let in, and
// from that moment on nothing more is written for it. The moments are all those at which the request turns to the database.

type Changing = Exclude<(typeof APP_ROUTES)[number], `GET ${string}`>
interface Ask {
  path: string
  body?: object | Buffer
}
interface World {
  score: Joined
  phone: MadeUpPhone
  /** An agent that can run commands, and the chat with it. */
  worker: string
  chatId: string
}
interface Walk {
  /** What is there before; asked for again only when `each` says so. */
  prepare(world: World): Promise<Ask>
  each?: true
  /** What was written is carried out at once, which changes what is looked at. */
  goesOn?: true
  /** Everything that this route may change. */
  trace(world: World, ask: Ask): unknown
}
const count = (score: Joined, from: string, ...args: string[]) =>
  rowsOf(score, `SELECT count(*) AS n FROM ${from}`, ...args)[0]!['n']
const idIn = (path: string, at: number) => path.split('/')[at]!
const folderOf = (agentId: string) => {
  const folder = join(tmpdir(), 'score-workspaces', agentId)
  return existsSync(folder) ? readdirSync(folder, { recursive: true }).map(String).sort() : []
}

const everyone = (score: Joined) =>
  rowsOf(score, 'SELECT paused_at FROM team_state')[0]!['paused_at']
const acts = (score: Joined) => count(score, 'phone_acts')

/** A press on a task that nobody has started. */
async function pressOn(
  phone: MadeUpPhone,
  agentId: string,
  route: string,
  body: object,
): Promise<Ask> {
  const { id } = await phone.good('POST', '/tasks', { key: randomUUID(), title: 'To press', agentId, start: 'later' }) // prettier-ignore
  const { changedAt } = await phone.good('GET', `/tasks/${id}`)
  return { path: `/tasks/${id}/${route}`, body: { key: randomUUID(), seen: changedAt, ...body } }
}

/** The folder of Knowledge of each made-up Score. */
const roots = new WeakMap<Joined, string>()
/** Asks something of a note of its own. */
const onNote = (
  way: string,
  more: (phone: MadeUpPhone, path: string) => object | Promise<object>,
): Walk => ({
  // prettier-ignore
  async prepare({ score, phone }) {
    roots.set(score, await rootOf(score))
    const path = await newNote(phone, 'For the walk')
    const { etag } = await open(phone, path)
    return { path: `/notes/${way}`, body: { path, etag, ...(await more(phone, path)) } }
  },
  trace: ({ score }) => [filesIn(roots.get(score)!), count(score, 'knowledge_rights')],
})
const withKey = () => ({ key: randomUUID() })
/** Asks something of a line that the agent remembers. */
const onFact = (way: string, more: object): Walk => ({
  async prepare({ score, phone, worker }) {
    roots.set(score, await rootOf(score))
    await score.api('POST', `/api/agents/${worker}/memory-folder/facts`, { text: 'For the walk' })
    const { path, line, etag } = (await phone.good('GET', `/memory/${worker}`)).facts[0]
    const body = { key: randomUUID(), path, line, ...(way === 'correct' ? { etag } : {}), ...more }
    return { path: `/memory/${worker}/${way}`, body }
  },
  trace: ({ score }) => filesIn(roots.get(score)!),
})

const WALKS: Record<Changing, Walk> = {
  'POST /notes': {
    async prepare({ score }) {
      roots.set(score, await rootOf(score))
      const body = { key: randomUUID(), folder: 'New', title: 'For the walk', text: 'Written' }
      return { path: '/notes', body }
    },
    trace: ({ score }) => filesIn(roots.get(score)!),
  },
  'POST /notes/save': onNote('save', () => ({ changes: [{ from: 0, to: 0, insert: 'x' }] })),
  'POST /notes/tag': {
    ...onNote('tag', () => ({ add: ['walked'], etag: undefined })),
  },
  'POST /notes/move': onNote('move', () => ({ ...withKey(), to: 'Walked.md' })),
  'POST /notes/delete': onNote('delete', withKey),
  'POST /notes/restore': onNote('restore', async (phone, path) => {
    // Moved in between, or what is written now would become a part of the first version.
    const to = 'Restored on the walk.md'
    const { etag } = await open(phone, path)
    const moved = await phone.good('POST', '/notes/move', { ...withKey(), path, etag, to })
    const changes = [{ from: 0, to: 0, insert: 'newer ' }]
    const saved = await phone.good('POST', '/notes/save', { path: to, etag: moved.etag, changes })
    const { items } = await phone.good('GET', `/notes/versions?path=${encodeURIComponent(to)}`)
    return { ...withKey(), path: to, etag: saved.etag, commit: items.at(-1).commit }
  }),
  'POST /notes/bring-back': onNote('bring-back', async (phone, path) => {
    const { etag } = await open(phone, path)
    const { commit } = await phone.good('POST', '/notes/delete', { ...withKey(), path, etag })
    return { ...withKey(), etag: undefined, commit }
  }),
  'POST /memory/:agentId/correct': onFact('correct', { text: 'Walked over' }),
  'POST /memory/:agentId/forget': onFact('forget', {}),
  'POST /chats/:chatId/messages': {
    async prepare({ phone, chatId }) {
      const file = await phone.good('POST', '/files?name=walk.txt', Buffer.from('For the walk'))
      return {
        path: `/chats/${chatId}/messages`,
        body: { key: randomUUID(), text: 'For the walk', files: [file.id] },
      }
    },
    trace: ({ score, chatId, worker }) => [
      count(score, "messages WHERE room_id = ? AND author_kind = 'you'", chatId),
      count(score, 'jobs WHERE room_id = ?', chatId),
      // The file is put into the agent's folder.
      folderOf(worker).filter((name) => name.includes('walk')),
    ],
  },
  'POST /chats/:chatId/messages/:messageId/stop': {
    each: true,
    async prepare({ phone, chatId }) {
      const path = `/chats/${chatId}/messages`
      await phone.good('POST', path, { key: randomUUID(), text: 'Go [fake:slow]' })
      for (;;) {
        const { items } = AppMessagesSchema.parse(await phone.good('GET', path))
        const writing = items.find((message) => message.writing)
        if (writing) return { path: `${path}/${writing.id}/stop` }
        await wait(5)
      }
    },
    trace: ({ score }, { path }) =>
      rowsOf(score, 'SELECT stop_requested_at FROM message_runs WHERE message_id = ?', idIn(path, 4)), // prettier-ignore
  },
  'POST /chats/:chatId/read': {
    async prepare({ score, phone, chatId }) {
      const path = `/chats/${chatId}`
      await phone.good('POST', `${path}/messages`, { key: randomUUID(), text: 'To be read' })
      await until(() => count(score, "message_runs WHERE room_id = ? AND state != 'completed'", chatId) === 0) // prettier-ignore
      const { items } = AppMessagesSchema.parse(await phone.good('GET', `${path}/messages`))
      return { path: `${path}/read`, body: { messageId: items[0]!.id } }
    },
    trace: ({ score, chatId }) => rowsOf(score, 'SELECT * FROM rooms WHERE id = ?', chatId),
  },
  'POST /chats/:chatId/messages/:messageId/add': {
    async prepare({ score, phone }) {
      const room = await score.api<{ id: string }>('POST', '/api/rooms', { name: 'walk', members: ['lead', 'builder'] }) // prettier-ignore
      const file = await phone.good('POST', '/files?name=walk-add.txt', Buffer.from('For the walk'))
      const { id } = await phone.good('POST', `/chats/${room.id}/messages`, { key: randomUUID(), text: 'Come @designer', files: [file.id] }) // prettier-ignore
      return { path: `/chats/${room.id}/messages/${id}/add`, body: { agentId: 'designer' } }
    },
    trace: ({ score }, { path }) => [
      rowsOf(score, 'SELECT members FROM rooms WHERE id = ?', idIn(path, 2)),
      count(score, "message_runs WHERE room_id = ? AND agent_id = 'designer'", idIn(path, 2)),
    ],
  },
  'POST /waiting/approvals/:approvalId': {
    goesOn: true,
    async prepare({ score, phone, chatId, worker }) {
      const [job] = rowsOf(score, 'SELECT id FROM jobs WHERE room_id = ? LIMIT 1', chatId)
      await say(score, { id: String(job!['id']), roomId: chatId }, 'Tidy up [fake:dangerous]')
      await until(() => count(score, "approvals WHERE status = 'pending' AND profile = ?", worker)) // prettier-ignore
      const { items } = AppWaitingSchema.parse(await phone.good('GET', '/waiting'))
      const card = items.find((one): one is AppApproval => one.kind === 'approval' && one.agentId === worker)! // prettier-ignore
      return { path: `/waiting/approvals/${card.id}`, body: phone.approve(card) }
    },
    trace: ({ score }, { path }) => [
      rowsOf(score, 'SELECT status, phase FROM approvals WHERE id = ?', idIn(path, 3)),
      count(score, 'approval_deliveries WHERE approval_id = ?', idIn(path, 3)),
    ],
  },
  'POST /waiting/questions/:questionId': {
    goesOn: true,
    async prepare({ score, phone }) {
      const { items } = AppChatsSchema.parse(await phone.good('GET', '/chats'))
      const chat = items.find(({ agentId }) => agentId === 'designer')!
      await phone.good('POST', `/chats/${chat.id}/messages`, { key: randomUUID(), text: 'Please ask me to pick' }) // prettier-ignore
      await until(() => count(score, "agent_questions WHERE status = 'pending' AND profile = 'designer'")) // prettier-ignore
      const asked = AppWaitingSchema.parse(await phone.good('GET', '/waiting')).items.find((one) => one.kind === 'question')! // prettier-ignore
      return { path: `/waiting/questions/${asked.id}`, body: { answer: asked.options[0]! } }
    },
    trace: ({ score }, { path }) =>
      rowsOf(score, 'SELECT status, delivery FROM agent_questions WHERE id = ?', idIn(path, 3)),
  },
  'POST /tasks': {
    prepare: async ({ worker }) => ({
      path: '/tasks',
      body: { key: randomUUID(), title: 'For the walk', agentId: worker, start: 'now' },
    }),
    // `wanted`: somebody pressed Start.
    trace: ({ score }) => rowsOf(score, "SELECT id, wanted FROM score_tasks WHERE title = 'For the walk'"), // prettier-ignore
  },
  'POST /tasks/start': {
    goesOn: true,
    async prepare({ score, phone, worker }) {
      const card = await cardOf(phone, asksStart(score, { assignee: worker }))
      return { path: '/tasks/start', body: phone.start([card]) }
    },
    trace: ({ score }, { body }) => {
      const { tasks } = body as { tasks: { id: string }[] }
      return rowsOf(score, 'SELECT wanted, asks_start FROM score_tasks WHERE id = ?', tasks[0]!.id)
    },
  },
  'POST /tasks/:taskId/change': {
    goesOn: true,
    async prepare({ score, phone, worker }) {
      const { id } = await phone.good('POST', '/tasks', { key: randomUUID(), title: 'To change', agentId: worker, start: 'now' }) // prettier-ignore
      await until(() => count(score, "score_tasks WHERE id = ? AND status IN ('review', 'blocked', 'done')", id)) // prettier-ignore
      await wait(100)
      const { items } = AppTasksSchema.parse(await phone.good('GET', '/tasks'))
      const { changedAt } = items.find((task) => task.id === id)!
      return { path: `/tasks/${id}/change`, body: { text: 'Shorter', seen: changedAt } }
    },
    trace: ({ score }, { path }) =>
      rowsOf(score, 'SELECT * FROM score_tasks WHERE id = ?', idIn(path, 2)),
  },
  'POST /tasks/:taskId/act': {
    prepare: ({ phone, worker }) => pressOn(phone, worker, 'act', { action: 'comment', text: 'And quickly' }), // prettier-ignore
    trace: ({ score }, { path }) =>
      count(score, "score_task_activity WHERE task_id = ? AND kind = 'comment'", idIn(path, 2)),
  },
  'POST /tasks/:taskId/edit': {
    prepare: ({ phone, worker }) => pressOn(phone, worker, 'edit', { check: true }),
    trace: ({ score }, { path }) =>
      rowsOf(score, 'SELECT check_result FROM score_tasks WHERE id = ?', idIn(path, 2)),
  },
  'POST /screens/:agentId/stop': {
    goesOn: true,
    async prepare({ score, chatId, worker }) {
      await score.api('PATCH', `/api/agents/${worker}/profile`, { screen: true })
      const [job] = rowsOf(score, 'SELECT id FROM jobs WHERE room_id = ? LIMIT 1', chatId)
      const run = await say(score, { id: String(job!['id']), roomId: chatId }, 'Tidy up [fake:dangerous]') // prettier-ignore
      await until(() => count(score, "approvals WHERE status = 'pending' AND run_id = ?", run))
      return { path: `/screens/${worker}/stop`, body: { key: randomUUID(), run } }
    },
    trace: ({ score }, { body }) => [
      rowsOf(score, 'SELECT stop_requested_at FROM message_runs WHERE run_id = ?', (body as { run: string }).run), // prettier-ignore
      acts(score),
    ],
  },
  'POST /settings/pause-all': {
    prepare: async () => ({ path: '/settings/pause-all', body: { seen: null } }),
    trace: ({ score }) => [everyone(score), acts(score)],
  },
  'POST /settings/resume-all': {
    async prepare({ score, phone }) {
      await score.api('POST', '/api/team/pause')
      const seen = String(everyone(score))
      const signature = phone.yes({ act: 'resume_all', seen })
      return { path: '/settings/resume-all', body: { seen, signature } }
    },
    trace: ({ score }) => [everyone(score), acts(score)],
  },
  'POST /settings/agents/:agentId/pause': {
    prepare: async ({ worker }) => ({
      path: `/settings/agents/${worker}/pause`,
      body: { seen: null },
    }),
    trace: ({ score }) => [rowsOf(score, 'SELECT * FROM agent_pauses'), acts(score)],
  },
  'POST /settings/agents/:agentId/resume': {
    async prepare({ score, phone, worker: agentId }) {
      await score.api('POST', `/api/agents/${agentId}/pause`)
      const [pause] = rowsOf(
        score,
        'SELECT paused_at FROM agent_pauses WHERE agent_id = ?',
        agentId,
      )
      const seen = String(pause!['paused_at'])
      const signature = phone.yes({ act: 'resume', agentId, seen })
      return { path: `/settings/agents/${agentId}/resume`, body: { seen, signature } }
    },
    trace: ({ score }) => [rowsOf(score, 'SELECT * FROM agent_pauses'), acts(score)],
  },
  'POST /settings/agents/:agentId/model': {
    async prepare({ phone, worker: agentId }) {
      const path = `/settings/agents/${agentId}`
      const { now: from, changedAt: seen, items } = AppAgentModelsSchema.parse(await phone.good('GET', `${path}/models`)) // prettier-ignore
      const other = items.find((one) => one.providerId === from.providerId && one.model !== from.model)! // prettier-ignore
      const to = { providerId: other.providerId, model: other.model }
      const signature = phone.yes({ act: 'model', agentId, seen, from, to })
      return { path: `${path}/model`, body: { from, seen, to, signature } }
    },
    trace: ({ score, worker }) => [
      rowsOf(score, 'SELECT provider_id, model FROM agent_profiles WHERE id = ?', worker),
      acts(score),
    ],
  },
  'POST /files': {
    prepare: async () => ({ path: '/files?name=new.txt', body: Buffer.from('New for the walk') }),
    trace: ({ score }) => count(score, 'media'),
  },
  'PUT /device/settings': {
    prepare: async () => ({
      path: '/device/settings',
      body: { ...FIRST_PHONE_SETTINGS, messages: true },
    }),
    trace: ({ score }) => rowsOf(score, 'SELECT settings FROM phones'),
  },
  'DELETE /device': {
    prepare: async () => ({ path: '/device' }),
    trace: ({ score }) => rowsOf(score, 'SELECT mark FROM phone_door'),
  },
}

/** Removes every phone just before the request turns to the database for the `nth` time after it was let in. */
function removeAt({ score, phone }: World, nth: number, trace: () => unknown) {
  const { db } = score.server
  const old = '2020-01-01T00:00:00.000Z'
  db.sqlite.prepare("UPDATE phones SET last_seen_at = ?, last_place = 'home'").run(old)
  let left = nth
  const state = { removed: false, then: undefined as unknown }
  const isIn = () =>
    db.sqlite.prepare('SELECT 1 FROM phones WHERE id = ? AND last_seen_at > ?').get(phone.id, old)
  const own = { tx: db.tx, read: db.read }
  for (const way of ['tx', 'read'] as const)
    db[way] = ((work: never) => {
      if (left > 0 && !db.sqlite.isTransaction && isIn() && (left -= 1) === 0) {
        db.sqlite.exec('DELETE FROM phones')
        Object.assign(state, { removed: true, then: trace() })
      }
      return own[way].call(db, work)
    }) as never
  return {
    state,
    end() {
      Object.assign(db, own)
    },
  }
}

test('the walk is over every route of the app that changes something', () => {
  expect(Object.keys(WALKS).sort()).toEqual(APP_ROUTES.filter((route) => !route.startsWith('GET ')).sort()) // prettier-ignore
})
test.each(Object.entries(WALKS))(
  'removed at any moment during “%s”: nothing more is written',
  async (route, walk) => {
    const { score } = await withDoor()
    const phone = await linkPhone(score)
    const { id: worker, chat } = await addWorker(score)
    const world: World = { score, phone, worker, chatId: chat.roomId }
    const { sqlite } = score.server.db
    const row = sqlite.prepare('SELECT * FROM phones').get()!
    let ask = await walk.prepare(world)
    let before = walk.trace(world, ask)
    const statuses: number[] = []
    for (let nth = 1; ; nth++) {
      expect(nth, 'It never went through').toBeLessThan(60)
      if (walk.each && nth > 1) {
        ask = await walk.prepare(world)
        before = walk.trace(world, ask)
      }
      const removal = removeAt(world, nth, () => walk.trace(world, ask))
      const { status, json } = await phone.ask(route.split(' ')[0]!, ask.path, ask.body)
      removal.end()
      statuses.push(status)
      // What it may have set going has time to show itself.
      await wait(20)
      const { removed, then } = removal.state
      if (status < 300) {
        // Everything was written before the phone was removed, or it wasn't removed at all.
        if (removed) expect(then).not.toEqual(before)
        if (removed && !walk.goesOn) expect(walk.trace(world, ask)).toEqual(then)
        break
      }
      expect([nth, removed, status, json.error.code]).toEqual([nth, true, 401, 'not_linked'])
      expect(walk.trace(world, ask), `at ${nth}`).toEqual(then)
      sqlite.prepare(`INSERT INTO phones (${Object.keys(row).join()}) VALUES (${Object.keys(row).map(() => '?').join()})`).run(...Object.values(row)) // prettier-ignore
      // A file is known only of the phone that brought it, and it went with the phone.
      if (route === 'POST /chats/:chatId/messages') ask = await walk.prepare(world)
    }
    // Otherwise the trace would show nothing of this route, or the phone would never have been removed in time.
    expect(statuses.length, route).toBeGreaterThan(1)
    expect(walk.trace(world, ask)).not.toEqual(before)
    phone.leave()
  },
  60_000,
)
