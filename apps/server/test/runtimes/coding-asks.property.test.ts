import fc from 'fast-check'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { finishDelivery } from '../../src/domain/approval-outbox.ts'
import { closeAgentApprovals } from '../../src/domain/approval-runs.ts'
import { actionable, readApprovalRow, readDelivery } from '../../src/domain/approval-store.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import type { AskAnswer, Asker } from '../../src/runtimes/coding/asks/ask-session.ts'
import { CodingAsks } from '../../src/runtimes/coding/asks/asks.ts'
import { TurnClock } from '../../src/runtimes/coding/asks/turn-clock.ts'
import { insertCodingAgent, updateCodingAgent } from '../../src/runtimes/coding/store.ts'
import { newTranslation, terminalObservation } from '../../src/runtimes/coding/translate.ts'
import { insertRow } from '../db-helpers.ts'

// Invariants NEW CC-11a to c: whatever order questions, answers, double answers, Stop, a crash, a new start and the end of the
// run come in, a question gets one answer at most, "allow" only after a stored yes for the same call while the run is open,
// and nothing stays waiting.

let dir: string
let db: ScoreDb
let ingest: Ingest
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-asks-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  ingest = createIngest(db)
})
afterEach(async () => {
  await ingest.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const OPEN = "('queued', 'running', 'waiting_for_approval')"
const now = () => new Date().toISOString()

type Step =
  | { do: 'ask'; command: number }
  | { do: 'answer'; which: number; choice: 'once' | 'session' | 'deny' }
  /** The answer arrives twice, the second time another one. */
  | { do: 'twice'; which: number }
  | { do: 'letGo'; which: number }
  | { do: 'level' }
  | { do: 'stop' }
  | { do: 'crash' }
  | { do: 'end' }
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ do: fc.constant('ask' as const), command: fc.nat(2) }) },
  {
    weight: 6,
    arbitrary: fc.record({
      do: fc.constant('answer' as const),
      which: fc.nat(5),
      choice: fc.constantFrom('once' as const, 'session' as const, 'deny' as const),
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('twice' as const), which: fc.nat(5) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('letGo' as const), which: fc.nat(5) }) },
  ...(['level', 'stop', 'crash', 'end'] as const).map((one) => ({
    weight: 1,
    arbitrary: fc.constant({ do: one } as Step),
  })),
)

interface Asked {
  id: string
  command: string
  answers: AskAnswer[]
  /** Whether the run could still be allowed anything at the moment of the answer. */
  openThen: boolean[]
  gone: AbortController
  done: Promise<void>
}

let round = 0
async function play(steps: readonly Step[]): Promise<void> {
  round += 1
  const agentId = `coder-${round}`
  const runId = `cr_${round}`
  const jobId = `job-${round}`
  const { sqlite } = db
  insertCodingAgent(sqlite, {
    ...{ id: agentId, name: 'Coder', role: '', runtime: 'claude-code', workspace: '/work' },
    ...{ permission: 'workspace-write', model: null, createdAt: now() },
    style: { color: '#19C39A', shape: 'hexagon' },
  })
  sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, status, started_at, updated_at, runtime)
       VALUES (?, ?, 'score', 'running', ?, ?, 'claude-code')`,
    )
    .run(runId, agentId, now(), now())
  sqlite.exec('PRAGMA foreign_keys = OFF')
  insertRow(sqlite, 'jobs', {
    ...{ id: jobId, room_id: `room-${round}`, title: 'Work', state: 'working' },
    ...{ session_scheme: 'job', created_at: now(), updated_at: now() },
  })
  sqlite.exec('PRAGMA foreign_keys = ON')

  const clock = new TurnClock(60_000, () => undefined)
  const make = () =>
    new CodingAsks({
      ...{ db, ingest, graceMs: 1, onError: (error) => expect.fail(String(error)) },
      kept: () => ({ folders: [], files: [], settings: [], home: '/home/x', real: (path) => path }),
      contentOf: () => null,
    })
  let asks = make()
  const turn = { runId, agentId, jobId, label: 'Claude Code', folder: '/work', clock }
  const ask: Asker = asks.begin(turn)!
  const asked: Asked[] = []
  let over = false
  const isOpen = () =>
    sqlite.prepare(`SELECT 1 FROM runs WHERE id = ? AND status IN ${OPEN}`).get(runId) !==
      undefined && !over
  const cardOf = (one: Asked) =>
    sqlite.prepare('SELECT id FROM approvals WHERE request_id = ?').get(`${runId}:${one.id}`)?.[
      'id'
    ] as string | undefined
  const end = (status: 'completed' | 'cancelled' | 'interrupted', key: string) =>
    ingest.submit(
      terminalObservation(
        newTranslation(runId, agentId, null),
        { status, costKind: 'unknown' },
        key,
      ),
    )
  /** What the route and the outbox do with a person's answer. */
  const answer = async (one: Asked, choice: 'once' | 'session' | 'deny') => {
    const id = cardOf(one)
    if (id === undefined) return
    await ingest.submit({
      source: 'test',
      identity: `intent:${round}:${Math.random()}`,
      apply: ({ sqlite: tx }) => {
        const card = readApprovalRow(tx, id)!
        if (!actionable(tx, card) || readDelivery(tx, id)) return []
        tx.prepare(
          `INSERT INTO approval_deliveries (id, approval_id, choice, route, state, created_at, updated_at)
           VALUES (?, ?, ?, 'port', 'intent', ?, ?)`,
        ).run(`d-${id}`, id, choice, now(), now())
        return []
      },
    })
    const delivery = readDelivery(sqlite, id)
    if (!delivery || delivery.choice !== choice) return
    const said = asks.answered({ approvalId: id, runId, requestId: `${runId}:${one.id}`, choice })
    await ingest.submit({
      source: 'test',
      identity: `end:${round}:${Math.random()}`,
      apply: ({ sqlite: tx }) => finishDelivery(tx, delivery, said, now()),
    })
  }
  const settle = async () => {
    await ingest.flushListeners()
    await new Promise((resolve) => setTimeout(resolve, 1))
  }

  for (const one of steps) {
    if (one.do === 'ask') {
      const question: Asked = {
        id: `toolu_${asked.length}`,
        command: `du -sh part${one.command}`,
        ...{ answers: [], openThen: [], gone: new AbortController(), done: Promise.resolve() },
      }
      // The step is in the stream already, so the question doesn't wait for it.
      sqlite
        .prepare(
          `INSERT INTO tool_calls (run_id, seq, tool, preview, status, started_at, call_id) VALUES (?, ?, 'Bash', '', 'running', ?, ?)`,
        )
        .run(runId, asked.length + 1, now(), question.id)
      question.done = ask(
        { tool: 'Bash', toolUseId: question.id, input: { command: question.command } },
        question.gone.signal,
      ).then((said) => {
        question.answers.push(said)
        question.openThen.push(isOpen() && !question.gone.signal.aborted)
      })
      asked.push(question)
    } else if (one.do === 'answer' && asked.length)
      await answer(asked[one.which % asked.length]!, one.choice)
    else if (one.do === 'twice' && asked.length) {
      const which = asked[one.which % asked.length]!
      await Promise.all([answer(which, 'once'), answer(which, 'deny'), answer(which, 'once')])
    } else if (one.do === 'letGo' && asked.length) asked[one.which % asked.length]!.gone.abort()
    else if (one.do === 'level')
      await ingest.submit({
        source: 'test',
        identity: `level:${round}:${Math.random()}`,
        apply: ({ sqlite: tx }) => {
          updateCodingAgent(tx, agentId, { workspace: `/work/${Math.random()}` })
          return closeAgentApprovals(tx, agentId, now())
        },
      })
    else if (one.do === 'stop') {
      over = true
      asks.stop(runId)
      await end('cancelled', 'terminal')
    } else if (one.do === 'crash') {
      // Nothing of the old process answers any more, and the new one knows no question.
      over = true
      asks.close()
      asks = make()
      await end('interrupted', 'recovered')
    } else if (one.do === 'end') {
      await end('completed', 'ended')
      over = true
      asks.stop(runId)
    }
    await settle()
  }
  over = true
  asks.stop(runId)
  await end('cancelled', 'last')
  await Promise.all(asked.map((one) => one.done))
  asks.close()
  clock.stop()

  for (const one of asked) {
    expect(one.answers).toHaveLength(1)
    const allow = sqlite
      .prepare('SELECT * FROM coding_allows WHERE run_id = ? AND tool_use_id = ?')
      .get(runId, one.id)
    if (one.answers[0]!.behavior === 'deny') continue
    expect(one.openThen).toEqual([true])
    expect(allow).toBeDefined()
    const yes = readApprovalRow(sqlite, allow!['approval_id'] as string)!
    expect(yes).toMatchObject({ status: 'approved', decision_by: 'you', closed_reason: null })
    // A yes to exactly this command, also when it was given for the job.
    expect(yes.command).toBe(one.command)
    if (allow!['allowed_by'] === 'approval') expect(yes.request_id).toBe(`${runId}:${one.id}`)
    else expect(yes.decision_choice).toBe('session')
  }
  const left = sqlite
    .prepare("SELECT count(*) AS n FROM approvals WHERE run_id = ? AND status = 'pending'")
    .get(runId)
  expect(left).toEqual({ n: 0 })
}

test('at most one answer, "allow" only after a stored yes while the run is open, nothing left waiting', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 14 }), (steps) => play(steps)),
    { numRuns: 150 },
  )
  // The orders tried did reach every way a question ends.
  const count = (sql: string) => Number(db.sqlite.prepare(sql).get()!['n'])
  for (const by of ['approval', 'grant'])
    expect(
      count(`SELECT count(*) AS n FROM coding_allows WHERE allowed_by = '${by}'`),
    ).toBeGreaterThan(5)
  for (const why of ['run_ended', 'settings_changed', 'cancelled'])
    expect(
      count(`SELECT count(*) AS n FROM approvals WHERE closed_reason = '${why}'`),
    ).toBeGreaterThan(0)
}, 120_000)

test('the database itself refuses an "allow" that nobody said yes to', async () => {
  await play([
    { do: 'ask', command: 0 },
    { do: 'answer', which: 0, choice: 'deny' },
  ])
  const card = db.sqlite.prepare('SELECT * FROM approvals').get()!
  const insert = (over: Record<string, unknown> = {}) => {
    const row = {
      ...{ run_id: card['run_id'], tool_use_id: 'toolu_0', digest: card['command_digest'] },
      ...{ grant_key: 'x', allowed_by: 'approval', approval_id: card['id'], at: now(), ...over },
    } as Record<string, string>
    db.sqlite
      .prepare(
        `INSERT INTO coding_allows (${Object.keys(row).join(', ')}) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(...Object.values(row))
  }
  expect(() => insert()).toThrow('nobody allowed this')
  db.sqlite.prepare("UPDATE runs SET status = 'running'").run()
  expect(() => insert()).toThrow('nobody allowed this')
  expect(() => insert({ allowed_by: 'grant' })).toThrow('nobody allowed this')
})

test('the turn’s clock stands still while questions wait, and all their waiting has an end', () => {
  fc.assert(
    fc.property(
      fc.array(fc.record({ wait: fc.nat(5_000), overlap: fc.boolean(), work: fc.nat(500) }), {
        maxLength: 12,
      }),
      (parts) => {
        let at = 1_000
        const clock = new TurnClock(
          10_000,
          () => undefined,
          20_000,
          () => at,
        )
        let waited = 0
        for (const { wait, overlap, work } of parts) {
          clock.pause()
          // Two at once wait the same time, not twice.
          if (overlap) clock.pause()
          at += wait
          waited += wait
          expect(clock.mayWait).toBe(Math.max(0, 20_000 - waited))
          if (overlap) clock.resume()
          clock.resume()
          at += work
          expect(clock.mayWait).toBe(Math.max(0, 20_000 - waited))
        }
        clock.stop()
      },
    ),
  )
})
