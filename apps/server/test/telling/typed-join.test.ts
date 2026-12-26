import { expect, test } from 'vitest'
import { START } from '../apps/helpers.ts'
import { MONDAYS, refreshDesk } from '../apps/refresh-helpers.ts'
import { hermesJob, hermesTask, moveOver } from '../hermes-copy/copied-work-helpers.ts'
import { addAgent, rowsOf, start, type Joined } from '../score/join-helpers.ts'

// Decision 231: every way in by which a message, a task or a repeating job comes to stand under the person's name, on a whole
// server. Only what they typed is noted; what an agent, an app or Hermes wrote never is, whoever pressed the button.

const ASKS = 'Send the summary to Telegram'
const notes = (joined: Joined) =>
  rowsOf(joined, 'SELECT kind, id, says, text FROM typed_words ORDER BY kind, id')
async function ready() {
  const joined = await start()
  await addAgent(joined)
  await joined.api('PUT', '/api/home/main', { agentId: 'helper' })
  const { main } = await joined.api<{ main: { roomId: string; jobId: string } }>('GET', '/api/home')
  return { joined, main }
}

test('pressed suggestions of every kind leave no word of the person', async () => {
  const { joined, main } = await ready()
  const texts = [ASKS, `/assign @helper ${ASKS}`, `/routine @helper "0 9 * * *" ${ASKS}`]
  const actions: object[] = [
    { do: 'task', title: ASKS, text: ASKS },
    { do: 'give', agentId: 'helper', title: ASKS, text: ASKS },
    ...texts.map((text) => ({ do: 'answer', roomId: main.roomId, roomName: 'The helper', text })),
  ]
  for (const [n, action] of actions.entries()) {
    const id = `sg_${n}`
    joined.server.db.sqlite
      .prepare(`INSERT INTO home_suggestions (id, agent_id, at, title, why, source, source_key, pieces, action, outside)
                VALUES (?, 'helper', ?, 'T', 'W', ?, ?, '{}', ?, 0)`)
      .run(id, new Date().toISOString(), JSON.stringify({ kind: 'room', label: 'x', link: null }), `room:${main.roomId}`, JSON.stringify(action)) // prettier-ignore
    const response = await joined.request('POST', `/api/home/suggestions/${id}`, { do: 'go' })
    // Whether a command in it is taken is another matter; what it makes is not the person's.
    if (n < 3) expect(response.statusCode, response.body).toBe(200)
  }
  const theirs = rowsOf(joined, "SELECT 1 FROM messages WHERE author_kind = 'you' AND parts LIKE ?", `%${ASKS}%`) // prettier-ignore
  expect(theirs.length).toBeGreaterThan(0)
  expect(rowsOf(joined, "SELECT 1 FROM score_tasks WHERE created_by = 'you' AND title = ?", ASKS).length).toBeGreaterThan(1) // prettier-ignore
  expect(notes(joined)).toEqual([])
})

test('a message: what they typed counts, what the page put in doesn’t, and an edit keeps the two apart', async () => {
  const { joined, main } = await ready()
  const post = async (body: object) =>
    (
      await joined.api<{ message: { id: string } }>(
        'POST',
        `/api/rooms/${main.roomId}/messages`,
        body,
      )
    ).message.id
  const given = 'Change the app "Telegram news": '
  const first = await post({ text: `${given}make it blue`, given })
  expect(notes(joined)).toEqual([])
  // Beginning with somebody else's words, a correction adds none by itself.
  const second = await post({ text: `${given}make it green`, edits: first })
  expect(notes(joined)).toEqual([])
  const third = await post({ text: `${given}make it green. Tell me on Telegram.`, edits: second })
  expect(notes(joined)).toMatchObject([
    { kind: 'message', id: third, says: 'yes', text: 'Tell me on Telegram.' },
  ])
  const fourth = await post({ text: 'Make it red. Tell me on Telegram.', edits: third })
  expect(notes(joined)).toContainEqual({ kind: 'message', id: fourth, says: 'yes', text: 'Tell me on Telegram.' }) // prettier-ignore
})

test('a task: typed at first, changed, sent back; a tick or another title is no word about it', async () => {
  const { joined } = await ready()
  const { api } = joined
  const { id } = await api<{ id: string }>('POST', '/api/tasks', {
    title: 'Notes',
    body: ASKS,
    assignee: 'helper',
  })
  expect(notes(joined)).toEqual([{ kind: 'task', id, says: 'yes', text: ASKS }])
  await api('PATCH', `/api/tasks/${id}`, { title: 'The notes' })
  expect(notes(joined)).toHaveLength(1)
  await api('PATCH', `/api/tasks/${id}`, { body: 'Don’t use Telegram' })
  expect(notes(joined)).toMatchObject([{ says: 'no' }])
  await api('PATCH', `/api/tasks/${id}`, { body: 'As you like' })
  expect(notes(joined)).toEqual([])
  // One that an agent wrote.
  joined.server.db.sqlite.prepare("UPDATE score_tasks SET created_by = 'helper', origin = 'agent', body = ? WHERE id = ?").run(`- [ ] ${ASKS}`, id) // prettier-ignore
  await api('PATCH', `/api/tasks/${id}`, { title: 'Ours', body: `- [x] ${ASKS}` })
  expect(notes(joined)).toEqual([])
  joined.server.db.sqlite
    .prepare("UPDATE score_tasks SET status = 'review', tries = 1 WHERE id = ?")
    .run(id)
  await api('POST', `/api/tasks/${id}/actions`, { action: 'request_changes', text: ASKS })
  expect(notes(joined)).toEqual([{ kind: 'change', id, says: 'yes', text: ASKS }])
})

test('a repeating job: typed or changed by them; not the title that an app or Hermes gave it', async () => {
  const { joined } = await ready()
  const { id } = await joined.api<{ id: string }>('POST', '/api/agents/helper/routines', {
    ...{ title: 'Digest', prompt: ASKS, schedule: '0 9 * * *', timezone: 'UTC' },
  })
  expect(notes(joined)).toEqual([{ kind: 'job', id, says: 'yes', text: ASKS }])

  const desk = refreshDesk()
  const { sqlite } = desk.db
  const noted = () => sqlite.prepare('SELECT kind, says, text FROM typed_words').all()
  await desk.make(MONDAYS, 'Telegram news')
  const row = () => sqlite.prepare('SELECT id, title, prompt FROM score_repeating').get() as Record<'id' | 'title' | 'prompt', string> // prettier-ignore
  const { id: job, title, prompt } = row()
  expect(title).toContain('Telegram news')
  expect(noted()).toEqual([])
  // The form sends all of it back.
  await desk.workflows.patchRoutine(job, { title, prompt, schedule: '0 7 * * 1' }, {})
  expect(noted()).toEqual([])
  await desk.workflows.patchRoutine(job, { prompt: `${prompt}\n\nTell me on Telegram.` }, {})
  expect(noted()).toEqual([{ kind: 'job', says: 'yes', text: 'Tell me on Telegram.' }])
  sqlite.exec('DELETE FROM typed_words')
  // Copies from Hermes, whoever wrote those there.
  moveOver(desk.db, new Date(START).toISOString(), {
    jobs: [hermesJob({ name: ASKS, prompt: ASKS })],
    tasks: [hermesTask({ title: ASKS, body: ASKS })],
  })
  expect(sqlite.prepare('SELECT 1 FROM score_repeating WHERE prompt = ?').all(ASKS)).toHaveLength(1)
  expect(noted()).toEqual([])
})
