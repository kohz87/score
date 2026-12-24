import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { chainTo, insertRow, migrationDir, open, type Row } from './db-helpers.ts'

// Migration main_agent_rules (RT.U5-1, step B): one table for words from outside. What was marked stays, what a chat had read of
// the web is found again, and a connector without a sign-in counts for what it answered before.

const AT = '2026-12-01T00:00:00.000Z'

test('old marks, the chats that read the web and those that asked a connector are marked, and no other', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, chainTo('main_agent_rules', 'before'))
  const add = (table: string, row: Row) => insertRow(sqlite, table, row)
  add('rooms', { id: 'r', name: 'r', kind: 'room', members: '[]', created_at: AT, updated_at: AT })
  for (const id of ['mail', 'turn', 'session', 'told', 'asked', 'clean', 'hermes', 'curl'])
    add('jobs', { id, room_id: 'r', title: id, session_scheme: 'job', created_at: AT, updated_at: AT }) // prettier-ignore
  for (const [kind, id] of [
    ['job', 'mail'],
    ['note', 'a.md'],
    ['text', 'hash'],
    ['board', 'b'],
  ])
    // prettier-ignore
    add('stranger_words', { kind: kind!, id: id!, at: AT })
  const run = (id: string, job: string, tool: string, preview: string | null = null) => {
    add('runs', { id, profile: 'a', origin: 'score', session_id: `s-${id}`, status: 'completed', started_at: AT, updated_at: AT, runtime: 'score' }) // prettier-ignore
    add('score_sessions', { agent_id: 'a', session_id: `s-${id}`, room_id: 'r', job_id: job, created_at: AT }) // prettier-ignore
    add('tool_calls', { run_id: id, seq: 1, tool, preview, status: 'ok', started_at: AT })
  }
  run('one', 'session', 'web_search')
  run('two', 'clean', 'read_file')
  run('five', 'curl', 'terminal', 'curl -s https://x.example')
  run('six', 'clean', 'terminal', 'cat libcurl.md')
  run('three', 'asked', 'mcp_files_list')
  add('score_tool_runs', { request_id: 'q', run_id: 'three', step: 1, call: 1, tool: 'mcp', digest: 'd'.repeat(64), allowed_by: 'profile', state: 'ok', started_at: AT, ended_at: AT }) // prettier-ignore
  sqlite.exec(`
    INSERT INTO messages (id, room_id, job_id, author_kind, "to", parts, refs, streaming, created_at, updated_at)
      VALUES ('m', 'r', 'turn', 'you', '[]', '[]', '[]', 0, '${AT}', '${AT}');
    INSERT INTO runs (id, profile, origin, status, started_at, updated_at) VALUES ('four', 'h', 'score', 'completed', '${AT}', '${AT}');
    INSERT INTO tool_calls (run_id, seq, tool, status, started_at) VALUES ('four', 1, 'browser_click', 'ok', '${AT}');
    INSERT INTO message_runs (message_id, turn_id, parent_message_id, room_id, agent_id, chain_id, hop, input, agents, state, created_at, job_id, run_id)
      VALUES ('m', 't', 'm', 'r', 'h', 'm', 0, '', '[]', 'completed', '${AT}', 'turn', 'four');
    INSERT INTO messages (id, room_id, job_id, author_kind, "to", parts, refs, streaming, created_at, updated_at)
      VALUES ('m7', 'r', 'hermes', 'you', '[]', '[]', '[]', 0, '${AT}', '${AT}');
    INSERT INTO runs (id, profile, origin, status, started_at, updated_at, runtime) VALUES ('seven', 'h', 'score', 'completed', '${AT}', '${AT}', 'hermes');
    INSERT INTO tool_calls (run_id, seq, tool, status, started_at) VALUES ('seven', 1, 'mcp__gmail__get_thread', 'ok', '${AT}'), ('seven', 2, 'mcp__score__tasks_list', 'ok', '${AT}');
    INSERT INTO message_runs (message_id, turn_id, parent_message_id, room_id, agent_id, chain_id, hop, input, agents, state, created_at, job_id, run_id)
      VALUES ('m7', 't7', 'm7', 'r', 'h', 'm7', 0, '', '[]', 'completed', '${AT}', 'hermes', 'seven');
    INSERT INTO score_tasks (id, n, title, body, status, created_by, origin, wanted, revision, created_at, updated_at, completed_at, job_id, note)
      VALUES ('st_2', 2, 'x', '', 'done', 'you', 'person', 1, 0, '${AT}', '${AT}', '${AT}', 'session', 'what a page said'),
             ('st_3', 3, 'x', '', 'done', 'you', 'person', 1, 0, '${AT}', '${AT}', '${AT}', 'clean', 'what a file said'),
             ('st_4', 4, 'x', '', 'done', 'you', 'person', 1, 0, '${AT}', '${AT}', '${AT}', 'hermes', NULL);
    INSERT INTO score_tasks (id, n, title, body, status, created_by, origin, wanted, revision, created_at, updated_at, completed_at)
      VALUES ('st_1', 1, 'x', '', 'done', 'you', 'person', 1, 0, '${AT}', '${AT}', '${AT}');
    INSERT INTO passed_tasks (task_id, agent_id, room_id, job_id, chain_id, message_id, held, web) VALUES ('st_1', 'a', 'r', 'told', 'c', 'm', 1, 1);`)

  migrate(db, migrationDir)

  const marks = sqlite.prepare("SELECT kind || ' ' || id || ' ' || source AS mark FROM outside_words ORDER BY 1").all() // prettier-ignore
  expect(marks.map((row) => row['mark'])).toEqual([
    ...['board b strangers', 'job asked strangers', 'job curl web', 'job hermes strangers'],
    ...['job mail strangers', 'job session web', 'job told web', 'job turn web'],
    ...['note a.md strangers', 'task st_2 web', 'text hash strangers'],
  ])
  expect(sqlite.prepare('SELECT held, by_rule FROM passed_tasks').all()).toEqual([
    { held: 1, by_rule: 0 },
  ])
  // A mark goes with what it is on.
  sqlite.exec("DELETE FROM passed_tasks; DELETE FROM score_tasks; DELETE FROM jobs WHERE id = 'mail'") // prettier-ignore
  expect(sqlite.prepare("SELECT 1 FROM outside_words WHERE kind = 'job' AND id = 'mail'").all()).toEqual([]) // prettier-ignore
})
