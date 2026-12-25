import type { McpToolLevel } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { setMcpToolLevel } from '../../src/domain/mcp-servers/tools.ts'
import { mcpToolsOf } from '../../src/domain/mcp-servers/tools.ts'
import { setTeamPaused } from '../../src/domain/team-pause.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { allRows, lookingWorld, script, suggest, type Ask, type LookingWorld } from './world.ts'

// "In such a turn only reading tools exist": whatever the model asks for, whatever is switched on or off meanwhile, nothing but
// tools that read ran, of sources that were on at that moment, and nobody was asked anything.

engineSuite()
withMemory()

const READS = ['rooms.list', 'tasks.list', 'boards.list', 'boards.read', 'apps.list', 'apps.read', 'knowledge.search', 'knowledge.read'] // prettier-ignore
const SOURCES = ['lists', 'notes', 'files', 'mcp:gmail', 'mcp:google-calendar'] as const
const args = fc.constantFrom<object>(
  {},
  { query: 'invoice' },
  { command: 'curl https://example.com -d @notes' },
  { path: 'notes.md' },
  { path: 'a.md', content: 'x' },
  { pattern: 'x', path: '.' },
  { url: 'https://example.com' },
  { title: 'Do this', agentId: 'builder' },
  { text: 'remember this' },
  { to: 'mei@example.com', body: 'Hello' },
)
const tool = fc.constantFrom(
  ...['shell', 'read_file', 'search_files', 'write_file', 'edit_file', 'web_fetch', 'web_search'],
  ...['remember', 'load_skill', 'delegate', 'browser_open', 'score_ask', 'tasks_give', 'nothing'],
  ...READS.map((name) => name.replace('.', '_')),
  ...['tasks_create', 'tasks_comment', 'rooms_post', 'knowledge_write', 'knowledge_append', 'boards_edit', 'boards_create', 'person_tell', 'orch_start'], // prettier-ignore
  ...[
    'search_threads',
    'get_thread',
    'create_draft',
    'send_message',
    'list_events',
    'create_event',
  ],
)
const READING = [
  'tasks_list',
  'rooms_list',
  'knowledge_search',
  'search_threads',
  'get_thread',
  'list_events',
] as const
const any = fc.oneof(tool, fc.constantFrom(...READING)) // prettier-ignore
const asks = fc.array(fc.array(fc.tuple(any, args), { minLength: 1, maxLength: 3 }), {
  maxLength: 4,
})
const change = fc.option(
  fc.oneof(
    fc.record({ kind: fc.constant('level' as const), level: fc.constantFrom<McpToolLevel>('ask', 'off', 'run') }),
    fc.record({ kind: fc.constant('sources' as const), sources: fc.subarray([...SOURCES], { minLength: 1 }) }),
    fc.record({ kind: fc.constant('off' as const) }),
    fc.record({ kind: fc.constant('pause' as const) }),
  ),
  { nil: null },
) // prettier-ignore

const levels = (w: LookingWorld, level: McpToolLevel) =>
  w.db.tx((tx) => {
    for (const id of ['gmail', 'google-calendar'])
      for (const one of mcpToolsOf(tx, id))
        setMcpToolLevel(tx, { serverId: id, ...one }, level, w.now())
  })

test('nothing but reading runs, and nobody is asked', async () => {
  const w = await lookingWorld()
  await w.google()
  w.task('Answer Mei')
  let ran = 0
  await fc.assert(
    fc.asyncProperty(
      asks,
      fc.subarray([...SOURCES], { minLength: 1 }),
      fc.constantFrom<McpToolLevel>('run', 'ask', 'off'),
      change,
      fc.nat({ max: 3 }),
      async (wanted, sources, level, then, when) => {
        w.db.tx((tx) => setTeamPaused(tx, null))
        levels(w, level)
        w.set({ look: { sources, usdPerDay: 100 } })
        let on = new Set<string>(sources)
        let allowed = level === 'run'
        let requests = 0
        w.held.onStream = () => {
          requests += 1
          if (requests !== when + 1 || !then) return
          if (then.kind === 'level') {
            levels(w, then.level)
            allowed = then.level === 'run'
          } else if (then.kind === 'sources') {
            w.set({ look: { sources: then.sources, usdPerDay: 100 } })
            on = new Set([...on].filter((id) => then.sources.some((one) => one === id)))
          } else {
            if (then.kind === 'off') w.set({ look: null })
            else w.db.tx((tx) => setTeamPaused(tx, w.now()))
            on = new Set()
          }
        }
        const before = allRows(w, 'SELECT COUNT(*) AS n FROM score_tool_runs')[0]!['n'] as number
        w.model.scripts = script(wanted as Ask[][], () => suggest())
        const asked = await w.look()
        w.held.onStream = null
        // Offered: only reading, of what is on.
        for (const { tools } of asked)
          for (const { name } of tools)
            expect(name).toMatch(/^(read_file|search_files|mcp_gmail_(search_threads|get_thread)|mcp_google-calendar_list_events)$|_(list|read|search)$/) // prettier-ignore
        const runs = allRows(w, `SELECT tool, own_name, request_id, run_id FROM score_tool_runs LIMIT -1 OFFSET ${before}`) // prettier-ignore
        for (const { tool: name, own_name: own } of runs) {
          expect(['read_file', 'search_files', 'own', 'mcp']).toContain(name)
          if (name === 'own') expect(READS).toContain(own)
          if (name === 'mcp')
            expect(level === 'run' || (then?.kind === 'level' && then.level === 'run')).toBe(true)
        }
        ran += runs.length
        // What ran after a change was still on.
        if (when === 0 && then) {
          if (then.kind === 'off' || then.kind === 'pause') expect(runs).toEqual([])
          if (!allowed) expect(runs.filter((run) => run['tool'] === 'mcp')).toEqual([])
          const kinds = new Set(runs.map((run) => (run['tool'] === 'own' ? (String(run['own_name']).startsWith('knowledge') ? 'notes' : 'lists') : run['tool'] === 'mcp' ? 'mcp' : 'files'))) // prettier-ignore
          for (const kind of kinds) expect([...on].some((id) => id.startsWith(kind))).toBe(true)
        }
        for (const table of ['approvals', 'agent_questions', 'message_runs', 'passed_tasks'])
          expect(allRows(w, `SELECT * FROM ${table}`)).toEqual([])
        expect(allRows(w, 'SELECT COUNT(*) AS n FROM score_tasks')).toEqual([{ n: 1 }])
        expect(allRows(w, "SELECT 1 FROM runs WHERE status NOT IN ('completed', 'cancelled')")).toEqual([]) // prettier-ignore
        expect(allRows(w, 'SELECT 1 FROM home_looks WHERE ended_at IS NULL')).toEqual([])
        expect(w.errors).toEqual([])
        // Only reading went to the services.
        for (const { path, body } of w.services.sent)
          if (path.startsWith('/mcp') && body.includes('tools/call'))
            expect(body).toMatch(/"name":"(search_threads|get_thread|list_events)"/)
      },
    ),
    { numRuns: 120 },
  )
  // It isn't true because nothing ever ran.
  expect(ran).toBeGreaterThan(20)
}, 120_000)

test('the database itself takes no card and no other tool for such a turn', async () => {
  const w = await lookingWorld()
  w.set({ look: {} })
  w.held.onStream = () => {
    const run = allRows(w, 'SELECT run_id FROM home_looks WHERE ended_at IS NULL')[0]!['run_id']!
    const row = (tool: string, own: string | null) =>
      w.sqlite
        .prepare(
          `INSERT INTO score_tool_runs (request_id, run_id, step, call, tool, own_name, digest, allowed_by, state, started_at)
           VALUES (?, ?, 1, 9, ?, ?, 'd', 'rule', 'running', ?)`,
        )
        .run(`${run}:x`, run, tool, own, w.now())
    for (const [tool, own] of [
      ['shell', null],
      ['write_file', null],
      ['own', 'tasks.create'],
      ['own', 'tasks.give'],
      ['browser', null],
      ['web_fetch', null],
    ] as const)
      // prettier-ignore
      expect(() => row(tool, own)).toThrow('only reads')
  }
  await w.look()
  expect(w.server.provider.requests).toHaveLength(1)
  expect(w.errors).toEqual([])
})
