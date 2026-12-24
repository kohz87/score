import { AgentMemorySchema, MessageSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { memoryEngine, withMemory } from '../score/memory-tools-helpers.ts'
import { reply } from '../score/team-helpers.ts'
import { made, scoreAgentsSuite, world } from './score-agents-helpers.ts'

scoreAgentsSuite({ knowledge: true })
withMemory()

// Fixed bug: the text lived on in the step and in the transcript, and the agent read it there again. The log of events keeps
// it until its 7 days are over (R4-5f).
test('a note the agent wrote is gone from the chat and from what the model gets when the person forgets it', async () => {
  await made()
  const { db, ingest } = world.env
  const at = '2026-12-23T00:00:00.000Z'
  db.sqlite
    .prepare(
      `INSERT INTO rooms (id, name, kind, lead_agent_id, members, created_at, updated_at, routing)
       VALUES ('direct-writer', 'Writer', 'direct', 'writer', '["writer"]', ?1, ?1, 'exchanges')`,
    )
    .run(at)
  const text = 'Moves house in May'
  let calls = 0
  const engine = memoryEngine({ db, ingest, vault: world.vault! }, () =>
    calls++ === 0 ? reply('', ['remember', { text, about: 'person' }]) : reply('Done.'),
  )
  expect(await engine.turn('writer')).toMatchObject({ status: 'completed' })
  const tables = () =>
    (
      db.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as {
        name: string
      }[]
    )
      .map(({ name }) => name)
      .filter((name) =>
        JSON.stringify(db.sqlite.prepare(`SELECT * FROM "${name}"`).all()).includes(text),
      )
      .sort()
  expect(tables()).toEqual(expect.arrayContaining(['messages', 'score_entries', 'memory_versions', 'tool_calls'])) // prettier-ignore

  const page = await world.request('GET', '/api/agents/writer/memory-folder')
  const [note] = AgentMemorySchema.parse(page.json()).notes
  expect(note).toMatchObject({ name: 'About you', chat: { roomId: 'direct-writer' } })
  const forgot = await world.request('POST', '/api/knowledge/memory/forget', { path: note!.path })
  expect([forgot.statusCode, forgot.json()]).toEqual([200, { path: note!.path, inGit: false }])
  expect(tables()).toEqual(['events'])
  const told = db.sqlite
    .prepare("SELECT data FROM events WHERE type = 'message.updated' ORDER BY seq DESC LIMIT 1")
    .get() as { data: string }
  const { parts } = JSON.parse(told.data) as { parts: unknown }
  expect(JSON.stringify(MessageSchema.shape.parts.parse(parts))).toContain('[deleted]')

  await engine.turn('writer')
  const next = JSON.stringify(engine.requests.at(-1))
  expect(next).toContain('[deleted]')
  expect(next).not.toContain(text)
})
