import type { AgentMemory, AgentSummary } from '@score/contract'
import { expect, test } from 'vitest'
import { oldHome, rowsIn, startFake, talk } from './helpers.ts'

// A data folder from before RT.R7-8, when the team of fake mode ran on a made-up Hermes: everything the person had is still
// there, and the agents go on as Score's own.

/** What a person made or was told. Counters and times of change may move on, the content may not. */
const KEPT = {
  rooms: 'id, name, kind, role, members, lead_agent_id, workspace_id',
  messages: 'id, room_id, job_id, author_kind, author_agent_id, parts, created_at',
  jobs: 'id, room_id, title',
  boards: '*',
  board_items: '*',
  apps: 'id, name, room_id, made_by, current_version, data',
  app_versions: '*',
  media: 'id, sha256, content_type, size, refs',
  score_tasks: 'id, n, title, body, assignee',
  score_repeating: 'id, agent_id, title, prompt, schedule, timezone, enabled',
  score_skills: '*',
  task_projections: 'id',
  tool_calls: '*',
  watch_frames: '*',
} as const

test('an old home keeps every chat, board, app and file, and its agents are Score’s own now', async () => {
  const home = oldHome()
  // The one reply that the old team was still writing: it ends, and says so.
  const [begun, ...more] = rowsIn(
    home,
    `SELECT m.message_id AS id FROM message_runs m JOIN runs r ON r.id = m.run_id
     WHERE r.status = 'running' AND r.id LIKE 'fake-run:%'`,
  )
  expect([begun !== undefined, more]).toEqual([true, []])
  // Every column of that time: a later migration may add one to these tables.
  const kept = Object.entries(KEPT).map(([table, columns]) => {
    if (columns !== '*') return [table, columns] as const
    const names = rowsIn(home, `SELECT name FROM pragma_table_info('${table}')`)
    return [table, names.map(({ name }) => `"${String(name)}"`).join(', ')] as const
  })
  const read = () =>
    kept.map(
      ([table, columns]) =>
        [
          table,
          rowsIn(home, `SELECT ${columns} FROM ${table}`).map((row) => JSON.stringify(row)),
        ] as const,
    )
  const before = read()
  for (const [table, rows] of before) expect(rows.length, table).toBeGreaterThan(0)
  const facts = rowsIn(home, 'SELECT agent_id, text FROM score_memory')
  expect(facts.length).toBeGreaterThan(0)
  const oldRuns = rowsIn(home, 'SELECT id, status, runtime FROM runs')

  const first = await startFake(home)
  const { items } = await first.api<{ items: AgentSummary[] }>('GET', '/api/agents')
  const engines = Object.fromEntries(items.map(({ id, engine }) => [id, engine]))
  expect(engines).toEqual({
    ...{ lead: 'score', builder: 'score', reviewer: 'score', designer: 'score' },
    ...{ helper: 'score', tester: 'score' },
  })
  expect(items.find(({ id }) => id === 'helper')).toMatchObject({
    ...{ name: 'Helper', role: 'Builds small changes' },
    style: { color: '#2F6BFF', shape: 'hexagon' },
  })

  const now = new Map(read())
  for (const [table, rows] of before) {
    const there = new Set(now.get(table))
    expect(
      rows.filter((row) => !there.has(row) && !row.includes(String(begun!['id']))),
      table,
    ).toEqual([])
  }
  // RT.U2-13: what the agents knew stands in their folders in Knowledge now, and nowhere else.
  for (const { agent_id: agent, text } of facts) {
    const { notes } = await first.api<AgentMemory>(
      'GET',
      `/api/agents/${String(agent)}/memory-folder`,
    )
    const texts = await Promise.all(
      notes.map(({ path }) =>
        first.api<{ body: string }>('GET', `/api/knowledge/notes/${encodeURI(path)}`),
      ),
    )
    expect(texts.map(({ body }) => body).join('')).toContain(String(text))
  }
  expect(first.rows('SELECT 1 FROM score_memory')).toEqual([])
  const [ended] = first.rows(
    'SELECT streaming, parts FROM messages WHERE id = ?',
    String(begun!['id']),
  )
  expect(ended).toMatchObject({
    streaming: 0,
    parts: expect.stringMatching(/interrupted|stopped|restart/i),
  })
  // What ran is a record of Hermes: none is gone, and none is played on.
  const runs = new Map(
    first.rows('SELECT id, status, runtime FROM runs').map((run) => [run['id'], run]),
  )
  for (const run of oldRuns) {
    const stayed = runs.get(run['id'])!
    expect(stayed['runtime']).toBe(run['runtime'])
    if (/completed|failed|cancelled/.test(String(run['status']))) expect(stayed).toEqual(run)
  }
  const open = first.rows(
    "SELECT id FROM runs WHERE runtime = 'hermes' AND status IN ('queued', 'running', 'waiting_for_approval')",
  )
  for (const { id } of open) expect(id).toMatch(/^(seed_run_|run_sample_)/)

  // The old chat goes on, with the same agent, and the file is still in it.
  for (const agent of ['builder', 'helper']) {
    const [chat] = first.rows('SELECT room_id FROM jobs WHERE title = ?', `My chat with ${agent}`)
    expect(await talk(first, String(chat!['room_id']), 'Are you still there?')).toMatchObject({
      ...{ status: 'completed', runtime: 'score' },
    })
  }
  const [list] = first.rows('SELECT id FROM media WHERE size = 11')
  const file = await first.send('GET', `/api/media/${String(list!['id'])}`)
  expect([file.statusCode, file.body]).toEqual([200, 'milk\nbread\n'])
  await first.stop()

  // Once: the next start makes and moves nothing.
  const count = () =>
    rowsIn(
      home,
      `SELECT (SELECT count(*) FROM agent_profiles) AS agents, (SELECT count(*) FROM score_memory) AS notes,
              (SELECT count(*) FROM runs WHERE id LIKE 'seed!_history!_%' ESCAPE '!') AS history,
              (SELECT count(*) FROM rooms) AS rooms`,
    )[0]
  const once = count()
  const second = await startFake(home)
  await second.stop()
  expect(count()).toEqual(once)
}, 60_000)

test('an agent that the person removed stays removed', async () => {
  const home = oldHome()
  const first = await startFake(home)
  const [before] = first.rows("SELECT count(*) AS n FROM agents_proj WHERE id = 'designer'")
  expect(before).toBeDefined()
  first.server.db.sqlite.exec("UPDATE agent_profiles SET removed_at = 'now' WHERE id = 'designer'")
  await first.stop()
  const second = await startFake(home)
  const { items } = await second.api<{ items: AgentSummary[] }>('GET', '/api/agents')
  expect(items.map(({ id }) => id)).not.toContain('designer')
}, 60_000)
