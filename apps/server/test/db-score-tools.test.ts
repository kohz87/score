import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, expect, test } from 'vitest'
import type { ToolResult } from '../src/runtimes/score/tools/types.ts'
import { insertRow, takesRow, type Row } from './db-helpers.ts'
import { migrated, NOW, storeRun } from './engines/engines-helpers.ts'

// RT.R3-1: what the tables for grants, tool starts, sandboxes and MCP servers refuse (RT-runtime.md 12.1).

let sqlite: DatabaseSync
const insert = (table: string, row: Row) => insertRow(sqlite, table, row)
const takes = (table: string, row: Row) => takesRow(sqlite, table, row)

const approval = (id: string): Row => ({
  id,
  origin: 'score-agent',
  stage: 'human',
  target_kind: 'score_tool',
  profile: 'builder',
  session_key: 'run',
  run_id: 'run',
  request_id: `run:1:${id}`,
  command_digest: 'a'.repeat(64),
  expires_at: NOW,
  place: '{"kind":"docker","network":false,"folder":"/work/example"}',
  grant_text: 'This command, in this chat',
  surface: 'score',
  command: 'ls',
  description: 'List files',
  pattern_keys: '[]',
  choices: '["once","session","deny"]',
  phase: 'human_pending',
  status: 'pending',
  created_at: NOW,
  updated_at: NOW,
})
const started = (call: number, change: Row = {}): Row => ({
  request_id: `run:1:${call}`,
  run_id: 'run',
  step: 1,
  call,
  tool: 'shell',
  digest: 'a'.repeat(64),
  allowed_by: 'table',
  approval_id: null,
  state: 'started',
  started_at: NOW,
  ended_at: null,
  ...change,
})

beforeEach(() => {
  const db = migrated()
  sqlite = db.sqlite
  storeRun(db, 'run', 'builder', 'score')
  for (const id of ['1', '2']) insert('approvals', approval(id))
})

test('a start names an approval exactly when a person’s answer allowed it', () => {
  for (const allowed_by of ['table', 'off', 'go_ahead', 'profile', 'approval', 'grant', 'person'])
    for (const approval_id of [null, '1', 'nowhere']) {
      const answered = ['approval', 'grant'].includes(allowed_by)
      expect(
        takes('score_tool_runs', started(1, { allowed_by, approval_id })),
        `${allowed_by} ${approval_id}`,
      ).toBe(allowed_by !== 'person' && (answered ? approval_id === '1' : approval_id === null))
    }
})

test('one “once” starts one tool, and one request starts once', () => {
  const once = { allowed_by: 'approval', approval_id: '1' }
  insert('score_tool_runs', started(1, once))
  expect(takes('score_tool_runs', started(2, once))).toBe(false)
  expect(takes('score_tool_runs', started(2, { ...once, approval_id: '2' }))).toBe(true)
  // Also after the first one ended.
  sqlite.prepare("UPDATE score_tool_runs SET state = 'ok', ended_at = ?").run(NOW)
  expect(takes('score_tool_runs', started(2, once))).toBe(false)
  // A grant is used again and again.
  for (const call of [3, 4])
    insert('score_tool_runs', started(call, { ...once, allowed_by: 'grant' }))
  // The same place in the run under another id, and the same id at another place.
  expect(takes('score_tool_runs', started(1, { request_id: 'other' }))).toBe(false)
  expect(takes('score_tool_runs', started(5, { request_id: 'run:1:1' }))).toBe(false)
  expect(takes('score_tool_runs', started(5, { run_id: 'nowhere' }))).toBe(false)
  expect(takes('score_tool_runs', started(5, { digest: 'short' }))).toBe(false)
})

test('a start has an end exactly when its state says so', () => {
  for (const state of ['started', 'ok', 'error', 'unknown', 'stopped'])
    for (const ended_at of [null, NOW])
      expect(
        takes('score_tool_runs', started(1, { state, ended_at })),
        `${state} ${ended_at}`,
      ).toBe(state !== 'stopped' && (state === 'started') === (ended_at === null))
})

test('every way a tool can end has a state the table takes', () => {
  // A `Record`, so a way that is added or renamed doesn't compile until it is listed here.
  const ends: Record<ToolResult['state'], true> = { ok: true, error: true, unknown: true }
  for (const state of Object.keys(ends))
    expect(takes('score_tool_runs', started(1, { state, ended_at: NOW })), state).toBe(true)
})

test('a session has at most one live grant for a key, for an approval that exists', () => {
  const at = { created_at: NOW, updated_at: NOW }
  insert('rooms', { id: 'room', name: 'room', kind: 'room', members: '["builder"]', ...at })
  const job = sqlite.prepare('SELECT id FROM jobs').get()?.id as string | undefined
  if (!job)
    insert('jobs', { id: 'job', room_id: 'room', title: 'Job', session_scheme: 'job', ...at })
  insert('score_sessions', {
    agent_id: 'builder',
    session_id: 's',
    room_id: 'room',
    job_id: job ?? 'job',
    created_at: NOW,
  })
  const grant: Row = {
    approval_id: '1',
    agent_id: 'builder',
    session_id: 's',
    grant_key: 'key',
    created_at: NOW,
  }
  insert('score_grants', grant)
  const second = { ...grant, approval_id: '2' }
  expect(takes('score_grants', second)).toBe(false)
  expect(takes('score_grants', { ...second, grant_key: 'other' })).toBe(true)
  expect(takes('score_grants', { ...second, grant_key: 'other', session_id: 't' })).toBe(false)
  expect(takes('score_grants', { ...second, grant_key: 'other', approval_id: 'none' })).toBe(false)
  sqlite.prepare('UPDATE score_grants SET ended_at = ?').run(NOW)
  expect(takes('score_grants', second)).toBe(true)
})

test('a sandbox is a container with its id, or a process with its start time', () => {
  for (const kind of ['docker', 'local', 'none'])
    for (const container_id of [null, 'c'])
      for (const pid of [null, 1])
        for (const process_start of [null, '100'])
          expect(
            takes('score_sandboxes', {
              id: 'x',
              run_id: 'run',
              agent_id: 'builder',
              kind,
              container_id,
              pid,
              process_start,
              created_at: NOW,
            }),
          ).toBe(
            kind !== 'none' &&
              (kind === 'docker') === (container_id !== null) &&
              (pid === null) === (process_start === null),
          )
})

const server: Row = {
  id: 'example',
  label: 'Example',
  url: 'https://tools.example/mcp',
  origin: 'https://tools.example',
  created_at: NOW,
  updated_at: NOW,
}

test('an MCP server has a sealed secret exactly when it signs in, and none once it was removed', () => {
  for (const auth of ['none', 'bearer', 'header', 'basic'])
    for (const header_name of [null, 'x-key'])
      for (const secret_sealed of [null, 'sealed'])
        for (const removed_at of [null, NOW])
          expect(
            takes('mcp_servers', { ...server, auth, header_name, secret_sealed, removed_at }),
            JSON.stringify({ auth, header_name, secret_sealed, removed_at }),
          ).toBe(
            auth !== 'basic' &&
              (auth === 'none') === (secret_sealed === null) &&
              (auth === 'header') === (header_name !== null) &&
              (removed_at === null || secret_sealed === null),
          )
  const plain = { ...server, url: 'http://127.0.0.1:9000/mcp' }
  expect(takes('mcp_servers', plain)).toBe(false)
  expect(takes('mcp_servers', { ...plain, is_local: 1 })).toBe(true)
  for (const id of ['', 'Upper', 'a_b', 'a'.repeat(33)])
    expect(takes('mcp_servers', { ...server, id }), id).toBe(false)
})

test('a tool of an MCP server asks first until a person says otherwise', () => {
  insert('mcp_servers', server)
  const tool: Row = {
    server_id: 'example',
    name: 'search',
    input_schema: '{}',
    digest: 'a'.repeat(64),
    seen_at: NOW,
  }
  insert('mcp_server_tools', tool)
  expect(sqlite.prepare('SELECT level FROM mcp_server_tools').get()).toEqual({ level: 'ask' })
  expect(takes('mcp_server_tools', tool)).toBe(false)
  const other = { ...tool, name: 'other' }
  expect(takes('mcp_server_tools', other)).toBe(true)
  const refused: Row[] = [
    { level: 'always' },
    { digest: 'short' },
    { read_only_hint: 2 },
    { input_schema: 'not json' },
    { server_id: 'nowhere' },
  ]
  for (const change of refused)
    expect(takes('mcp_server_tools', { ...other, ...change }), JSON.stringify(change)).toBe(false)
  insert('mcp_server_agents', { server_id: 'example', agent_id: 'builder' })
  expect(takes('mcp_server_agents', { server_id: 'example', agent_id: 'builder' })).toBe(false)
  expect(takes('mcp_server_agents', { server_id: 'nowhere', agent_id: 'builder' })).toBe(false)
})
