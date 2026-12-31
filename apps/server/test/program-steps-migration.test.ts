import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { chainTo, insertRow, open, type Row } from './db-helpers.ts'

// Migration program_steps (decision 275): a chat that only a tool of the program itself had marked is free again, with its folder and the
// chats that this folder marked; whatever may hold text of strangers stays marked.

const AT = (n: number) => `2026-12-01T00:00:0${n}.000Z`

test('only what a tool of the program marked is freed', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, chainTo('program_steps', 'before'))
  const add = (table: string, row: Row) => insertRow(sqlite, table, row)
  /** A chat of an agent with these steps, marked as the version before marks it. */
  const chat = (id: string, tools: string[], more: { runtime?: string; folder?: string; source?: string; parts?: string } = {}) => {
    add('rooms', { id: `r-${id}`, name: id, kind: 'room', members: '[]', created_at: AT(0), updated_at: AT(0) })
    add('jobs', { id, room_id: `r-${id}`, title: id, session_scheme: 'job', source: more.source ?? null, created_at: AT(0), updated_at: AT(0) })
    add('messages', { id: `m-${id}`, room_id: `r-${id}`, job_id: id, author_kind: 'you', to: '[]', parts: more.parts ?? '[]', refs: '[]', streaming: 0, created_at: AT(0), updated_at: AT(0) })
    add('runs', { id: `run-${id}`, profile: 'a', origin: 'score', status: 'completed', started_at: AT(0), updated_at: AT(0), runtime: more.runtime ?? 'claude-code' })
    add('message_runs', { message_id: `m-${id}`, turn_id: `t-${id}`, parent_message_id: `m-${id}`, room_id: `r-${id}`, agent_id: 'a', chain_id: `m-${id}`, hop: 0, input: '', agents: '[]', state: 'completed', created_at: AT(0), job_id: id, run_id: `run-${id}` })
    tools.forEach((tool, n) => add('tool_calls', { run_id: `run-${id}`, seq: n + 1, tool, status: 'ok', started_at: AT(n + 1) }))
    if (more.folder) add('program_folders', { job_id: id, folder: more.folder })
  }
  const file = (folder: string) =>
    add('outside_files', { folder, path: 'a.ts', source: 'strangers', at: AT(3), how: 'changed', mark: null })
  const fromFolder = (id: string, folder: string) => {
    add('outside_folders', { job_id: id, folder })
    sqlite.prepare("INSERT INTO outside_words (kind, id, source) VALUES ('job', ?, 'strangers') ON CONFLICT DO NOTHING").run(id)
  }
  chat('message', ['Read', 'SendMessage'], { folder: '/p/clean' })
  chat('beside', ['Edit'], { folder: '/p/clean' })
  file('/p/clean')
  fromFolder('beside', '/p/clean')
  chat('screen', ['mcp__score_screen__look'])
  chat('codex', ['subagents.spawn_agent'], { runtime: 'codex' })
  // These stay.
  chat('mail', ['SendMessage', 'mcp__gmail__get_thread'], { folder: '/p/mail/app' })
  chat('near', ['Workflow'], { folder: '/p/mail' })
  file('/p/mail')
  fromFolder('near', '/p/mail')
  chat('asked', ['SendMessage', 'McpTaskCheck'])
  chat('trigger', ['SendMessage'], { source: '{"kind":"trigger"}' })
  chat('shared', ['SendMessage'], { parts: '[{"kind":"ref"}]' })
  chat('given', ['SendMessage'], { parts: '[{"kind":"text","text":"x","strangers":true}]' })
  chat('knowledge', ['SendMessage', 'mcp__score__notes_read'])
  chat('hermes', ['workflow'], { runtime: 'hermes' })
  chat('early', ['SendMessage'])
  sqlite.prepare("UPDATE outside_words SET at = ? WHERE id = 'early'").run(AT(0))
  const marked = (source: string) =>
    sqlite.prepare("SELECT id FROM outside_words WHERE kind = 'job' AND source = ? ORDER BY id").all(source).map(({ id }) => id)
  expect(marked('strangers')).toHaveLength(13)

  migrate(db, chainTo('program_steps', 'with'))
  expect(marked('strangers')).toEqual(['asked', 'early', 'given', 'hermes', 'knowledge', 'mail', 'near', 'shared', 'trigger'])
  expect(marked('web')).toEqual(['screen'])
  expect(sqlite.prepare('SELECT folder FROM outside_files').all()).toEqual([{ folder: '/p/mail' }])
  expect(sqlite.prepare("SELECT name FROM sqlite_schema WHERE name LIKE 'freed%'").all()).toEqual([])

  // From now on.
  const source = (runtime: string, tool: string, preview: string | null = null) => {
    sqlite.exec(`DELETE FROM tool_calls WHERE run_id = 'run-codex'; UPDATE runs SET runtime = '${runtime}' WHERE id = 'run-codex'`)
    add('tool_calls', { run_id: 'run-codex', seq: 1, tool, preview, status: 'ok', started_at: AT(1) })
    return sqlite.prepare("SELECT source FROM outside_steps WHERE run_id = 'run-codex'").get()!['source']
  }
  for (const tool of ['SendMessage', 'Workflow', 'ReportFindings', 'PushNotification', 'ListAgents', 'ScheduleWakeup'])
    expect([source('claude-code', tool), source('codex', tool)]).toEqual([null, 'strangers'])
  expect(source('claude-code', 'subagents.wait')).toBe('strangers')
  expect(source('codex', 'mcp.subagents.wait')).toBe('strangers')
  expect(source('codex', 'subagents.wait')).toBeNull()
  expect(source('codex', 'score_screen.look')).toBe('web')
  expect(source('codex', 'score_memory.remember')).toBe('strangers')
  for (const words of ['npm view x', 'pnpm info x', 'yarn npm info x', 'cd a && npm search x'])
    expect(source('codex', 'Bash', words)).toBe('web')
  expect(source('codex', 'Bash', 'npm install x')).toBeNull()
  // Only of Hermes the whole command was never here.
  expect([source('hermes', 'terminal', 'echo [redacted] x'), source('codex', 'Bash', 'echo [redacted] x')]).toEqual(['web', null])
  expect(source('hermes', 'terminal', `echo ${'a'.repeat(2000)}`)).toBe('web')
}) // prettier-ignore
