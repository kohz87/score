import fc from 'fast-check'
import { expect, test } from 'vitest'
import { approvalView, readApprovalRow } from '../../src/domain/approval-store.ts'
import { storeRun } from '../engines/engines-helpers.ts'
import { registerKnownSecret } from '../../src/redact.ts'
import { anyKey, shapedKey } from '../helpers/made-up-keys.ts'
import { AT, chatTexts, closeAll, copyOf, engineSuite, rows, runRow } from './engine-helpers.ts'
import { nothingOpen, shell, step, toolsWorld } from './tools-loop-helpers.ts'

engineSuite()

const CUT = 'Score restarted; whether this finished is unknown'

test('a tool that was running is not started again: nobody knows how it ended, and the next turn is told', async () => {
  const world = toolsWorld({ script: () => step('I look. ', shell('hang'), shell('ls')) })
  const runId = await world.start()
  await world.until(() => world.starts().length === 1)
  const after = toolsWorld({ made: copyOf(world.db), script: () => step('Hi.') })
  await after.engine.recover()
  nothingOpen(after.db)
  expect(runRow(after.db, runId)).toMatchObject({ status: 'interrupted' })
  expect(rows(after.db, 'SELECT state FROM score_tool_runs')).toEqual([{ state: 'unknown' }])
  expect(rows(after.db, 'SELECT status, result_preview FROM tool_calls')).toEqual([
    { status: 'error', result_preview: CUT },
  ])
  // What the model is told is made for each request; no result is made up in the transcript.
  expect(rows(after.db, "SELECT 1 FROM score_entries WHERE role = 'tool'")).toEqual([])
  await after.over(await after.start())
  const told = after.provider.requests[0]!.messages.find((message) => message.role === 'tool')!
  expect(told.parts.map((part) => (part.kind === 'tool_result' ? part.text : ''))).toEqual([
    CUT,
    'This never ran',
  ])
  expect(after.starts()).toEqual([])
  await world.engine.close()
})

test('a card that was open is closed for the person, and an answer to it afterwards does nothing', async () => {
  const world = toolsWorld({ script: () => step('', shell('rm -rf a')) })
  const runId = await world.start()
  await world.until(() => world.pending().length === 1)
  const id = String(world.pending()[0]!['id'])
  const after = toolsWorld({ made: copyOf(world.db), script: () => step('Hi.') })
  await after.engine.recover()
  expect(rows(after.db, 'SELECT closed_reason FROM approvals')).toEqual([
    { closed_reason: 'run_ended' },
  ])
  // The card says what ended the run, in the event too.
  expect(approvalView(after.db.sqlite, readApprovalRow(after.db.sqlite, id)!).closedReason).toBe(
    'restarted',
  )
  const told = rows(after.db, "SELECT data FROM events WHERE type = 'approval.updated'").at(-1)!
  expect(JSON.parse(String(told['data']))).toMatchObject({ id, closedReason: 'restarted' })
  expect(await after.gate.decide(id, 'once')).toBe(false)
  expect(
    await after.engine.deliverDecision({
      ...{ approvalId: id, runId, requestId: `${runId}:1:1`, choice: 'once' },
      ...{ origin: 'score-agent', profile: 'builder' },
    }),
  ).toBe('not_pending')
  expect(after.starts()).toEqual([])
  await world.engine.close()
})

test('recovery leaves the tools, cards and runs of the other engines alone', async () => {
  const made = copyOf()
  const { db } = made
  const engines = ['hermes', 'codex', 'claude-code', 'antigravity', 'opencode', 'score']
  for (const engine of engines) {
    storeRun(db, `run-${engine}`, engine === 'score' ? 'lead' : 'reviewer', engine)
    db.sqlite
      .prepare(
        "INSERT INTO tool_calls (run_id, seq, tool, preview, status, started_at) VALUES (?, 1, 'terminal', 'ls', 'running', ?)",
      )
      .run(`run-${engine}`, AT)
  }
  const others = () => [
    rows(db, "SELECT * FROM runs WHERE runtime != 'score'"),
    rows(db, "SELECT * FROM tool_calls WHERE run_id != 'run-score'"),
  ]
  const before = others()
  await toolsWorld({ made, script: () => step('Hi.') }).engine.recover()
  expect(others()).toEqual(before)
  expect(before[1]).toHaveLength(engines.length - 1)
  expect(runRow(db, 'run-score')).toMatchObject({ status: 'interrupted' })
  expect(rows(db, "SELECT status FROM tool_calls WHERE run_id = 'run-score'")).toEqual([
    { status: 'error' },
  ])
})

test('R3-9d: a sandbox that can’t be removed at the start holds back its own agent only', async () => {
  for (const cleanUp of [
    () => Promise.reject(new Error('no daemon')),
    // The daemon hangs: the clean-up gives up at its own limit and leaves the rows.
    () => Promise.resolve(),
  ]) {
    const world = toolsWorld({ script: () => step('', shell('hang')), daemonDown: () => true })
    const runId = await world.start()
    await world.until(() => world.starts().length === 1)
    const after = toolsWorld({
      made: copyOf(world.db),
      script: () => step('Hi.'),
      parts: { cleanUp },
    })
    await after.engine.recover()
    expect(after.status(runId)).toBe('interrupted')
    await expect(after.start()).rejects.toMatchObject({ code: 'no_place' })
    const lead = await after.start('lead')
    await after.over(lead)
    expect(after.status(lead)).toBe('completed')
    after.db.sqlite.prepare('UPDATE score_sandboxes SET gone_at = ?').run(AT)
    await after.over(await after.start())
    await world.engine.close()
  }
})

test('a tool that is broken says no more than that to the model, and the log gets the reason without keys', async () => {
  const key = `sk-${'q7Rm4'.repeat(9)}`
  registerKnownSecret(key)
  const world = toolsWorld({
    script: (n) => (n === 1 ? step('', shell(`boom ${key}`)) : step('Done.')),
  })
  const runId = await world.start()
  await world.over(runId)
  expect(world.status(runId)).toBe('completed')
  expect(JSON.stringify(world.provider.requests[1]!.messages)).toContain('The tool failed.')
  expect(world.errors).toHaveLength(1)
  expect(String(world.errors[0])).toContain('the sandbox broke')
  expect(String(world.errors[0])).not.toContain(key)
})

test('13 #15: a key in the arguments, the output or a file is in no row, event, request or error', async () => {
  let ran = 0
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(
        anyKey.map((key) => ({ key, known: true })),
        // JSON writes these two with a backslash, so the key looks different in the arguments of a call.
        anyKey.map((key) => ({ key: `${key.slice(0, 9)}"\\${key.slice(9)}`, known: true })),
        shapedKey.map((key) => ({ key, known: false })),
      ),
      fc.constantFrom('output', 'command', 'broken', 'file', 'stop', 'own', 'mcp', 'web'),
      async ({ key, known }, where) => {
        if (known) registerKnownSecret(key)
        const calls = {
          output: shell('ls'),
          command: shell(`ls ${key}`),
          broken: shell(`boom ${key}`),
          file: { callId: 'v', name: 'write_file', args: { path: 'a.txt', text: `a ${key} b` } },
          stop: shell(`hang ${key}`),
          own: { callId: 'v', name: 'ask_person', args: { question: `Is it ${key} now?` } },
          mcp: { callId: 'v', name: 'mcp_files_list', args: { [key]: [{ deep: `a ${key}` }] } },
          web: { callId: 'v', name: 'web_fetch', args: { url: `https://example.com/?q=${key}` } },
        }
        const world = toolsWorld({
          script: (n) => (n === 1 ? step('I look. ', calls[where]) : step('Done.')),
          output: () => ({ state: 'ok', text: `found ${key} there` }),
          askPerson: true,
        })
        const runId = await world.start()
        if (['file', 'mcp', 'web'].includes(where))
          await world.until(() => world.isOver(runId) || world.pending().length > 0)
        if (world.pending().length > 0) await world.answer(runId, 'once')
        if (where === 'stop' || where === 'own') {
          const waits = () => world.starts().length > 0 || world.asking.waiting(runId)
          await world.until(() => world.isOver(runId) || waits())
          await world.stop(runId)
        }
        await world.over(runId)
        ran += world.starts().length
        expect(chatTexts(world.db, runId).length).toBeGreaterThan(0)
        const tables = rows(
          world.db,
          "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE '%fts%'",
        ).map((row) => String(row['name']))
        const values = [
          ...tables.flatMap((table) =>
            rows(world.db, `SELECT * FROM "${table}"`).flatMap((row) => Object.values(row)),
          ),
          JSON.stringify(
            world.provider.requests.map(({ system, messages }) => ({ system, messages })),
          ),
          ...world.errors.map(String),
        ]
        const inJson = JSON.stringify(key).slice(1, -1)
        for (const value of values) {
          expect(String(value).includes(key)).toBe(false)
          expect(String(value).includes(inJson)).toBe(false)
        }
        await closeAll()
      },
    ),
    { numRuns: 130 },
  )
  expect(ran).toBeGreaterThan(50)
}, 30_000)
