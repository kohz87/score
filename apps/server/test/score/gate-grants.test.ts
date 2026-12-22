import { expect, test } from 'vitest'
import { closeJob, reopenJob } from '../../src/domain/exchanges/job-life.ts'
import { endGrants, liveGrants } from '../../src/runtimes/score/grants.ts'
import { grantKey } from '../../src/runtimes/score/tools/gate-rules.ts'
import { AT, copyOf, engineSuite, rows } from './engine-helpers.ts'
import { DANGEROUS, DOCKER, gateOn, openRun, tick, type GateWorld } from './gate-helpers.ts'

engineSuite()

const LATER = '2026-12-22T01:00:00.000Z'
/** Whether the call runs without a card; one that asks is left waiting. */
async function runsAtOnce(world: GateWorld, asked: Promise<{ do: string }>): Promise<boolean> {
  const before = world.cards().length
  const answer = await Promise.race([asked, tick().then(() => null)])
  expect(world.cards().length - before).toBe(answer ? 0 : 1)
  return answer?.do === 'run'
}
async function granted(command = DANGEROUS) {
  const world = gateOn()
  const run = openRun(world.db, 'r')
  const asked = world.shell(run, command)
  await world.answer('session')
  expect(await asked).toMatchObject({ do: 'run' })
  return { world, run }
}

test('“session” covers the second call with the same warnings', async () => {
  const { world, run } = await granted()
  expect(await runsAtOnce(world, world.shell(run, 'rm -rf dist', 2))).toBe(true)
  const id = world.cards()[0]!['id']
  expect(world.toolRows()).toMatchObject([
    { allowed_by: 'approval', approval_id: id },
    { allowed_by: 'grant', approval_id: id },
  ])
  // Another warning is another question.
  expect(await runsAtOnce(world, world.shell(run, 'git reset --hard', 3))).toBe(false)
})

test('“once” leaves no grant behind', async () => {
  const world = gateOn()
  const run = openRun(world.db, 'r')
  const asked = world.shell(run, DANGEROUS)
  await world.answer('once')
  await asked
  expect(rows(world.db, 'SELECT * FROM score_grants')).toEqual([])
  expect(await runsAtOnce(world, world.shell(run, DANGEROUS, 2))).toBe(false)
})

test.each([
  ['in a category that always asks', 'git push --force', 'git push --force other'],
  ['that can’t be checked', 'eval "$(cat x)"', 'eval "$(cat y)"'],
])('a grant for a command %s covers only that command', async (_, first, second) => {
  const { world, run } = await granted(first)
  expect(await runsAtOnce(world, world.shell(run, first, 2))).toBe(true)
  expect(await runsAtOnce(world, world.shell(run, second, 3))).toBe(false)
})

test('the card, the stored key and the next call agree on what “session” covers, for every pair of commands', async () => {
  const plain = [DANGEROUS, 'rm -rf dist']
  const exact = [
    ...['git push --force', 'git push --force other', 'git push -f'],
    ...['gh repo delete one/a', 'gh repo delete one/b', 'eval "$(cat x)"', 'eval "$(cat y)"'],
  ]
  for (const mode of ['manual', 'off'] as const) {
    // With approvals off only the categories that always ask still do.
    const commands = mode === 'off' ? exact.slice(0, 5) : [...plain, ...exact]
    for (const first of commands) {
      const world = gateOn()
      world.setMode(mode)
      const asked = world.shell(openRun(world.db, 'r'), first)
      await world.answer('session')
      expect(await asked, first).toMatchObject({ do: 'run' })
      const [card] = world.cards()
      const only = exact.includes(first)
      expect(String(card!['grant_text']).startsWith('Exactly this command'), first).toBe(only)
      const keys = JSON.parse(String(card!['pattern_keys'])) as string[]
      const call = { tool: 'shell', command: first, timeoutMs: 120_000 } as const
      expect(rows(world.db, 'SELECT grant_key FROM score_grants')).toEqual([
        { grant_key: grantKey(call, DOCKER, keys) },
      ])
      for (const [n, second] of commands.entries()) {
        // A run of its own: a call that asks is left waiting.
        const asks = world.shell(openRun(world.db, `r${n}`), second)
        const covered = only ? second === first : plain.includes(second)
        expect(await runsAtOnce(world, asks), `${first} then ${second}`).toBe(covered)
      }
    }
  }
})

test('none in another chat, folder, network setting or sandbox', async () => {
  const { world, run } = await granted()
  const { db } = world
  expect(await runsAtOnce(world, world.shell(openRun(db, 'q', 'builder', 's-2'), DANGEROUS))).toBe(
    false,
  )
  expect(await runsAtOnce(world, world.shell(openRun(db, 'l', 'lead'), DANGEROUS))).toBe(false)
  let step = 1
  for (const [change, place] of [
    ["workspace = '/work/other'", { ...DOCKER, folder: '/work/other' }],
    ['workspace = NULL, network = 1', { ...DOCKER, network: true }],
    ["network = 0, sandbox = 'local'", { ...DOCKER, sandbox: 'local' as const }],
  ] as const) {
    db.sqlite.exec(`UPDATE agent_profiles SET ${change} WHERE id = 'builder'`)
    const asked = world.ask(run, 'shell', { command: DANGEROUS }, { step: (step += 1), place })
    expect(await runsAtOnce(world, asked), change).toBe(false)
  }
})

test('a grant ends with its job, also when nobody ended it, and does not come back once it was ended', async () => {
  const { world, run } = await granted()
  const { db } = world
  // A chat's own thread is never closed; a job of its own is.
  db.sqlite.exec('UPDATE jobs SET is_default = 0')
  const live = () => liveGrants(db.sqlite, 'builder', 's-1').length
  expect(live()).toBe(1)
  db.tx((sqlite) => closeJob(sqlite, run.jobId, LATER))
  expect(live()).toBe(0)
  expect(await runsAtOnce(world, world.shell(run, DANGEROUS, 2))).toBe(false)
  db.tx((sqlite) => endGrants(sqlite, { jobId: run.jobId }, LATER))
  db.tx((sqlite) => reopenJob(sqlite, run.jobId, LATER))
  expect(live()).toBe(0)
})

test('`endGrants` ends exactly what it names', () => {
  const { db } = copyOf()
  const runs = [
    openRun(db, 'a'),
    openRun(db, 'b', 'builder', 's-2'),
    openRun(db, 'c', 'lead', 's-1'),
  ]
  const reset = () => {
    db.sqlite.exec('DELETE FROM score_grants; DELETE FROM approvals')
    for (const { runId, agentId, sessionId } of runs)
      for (const [n, at] of [AT, LATER].entries()) {
        const id = `${runId}${n}`
        db.sqlite
          .prepare(
            `INSERT INTO approvals (id, origin, stage, target_kind, profile, session_key, run_id, request_id, surface, command,
               command_digest, description, pattern_keys, choices, phase, status, created_at, expires_at, updated_at, place, grant_text)
             VALUES (?1, 'score-agent', 'human', 'score_tool', ?2, ?3, ?3, ?1, 'score', 'x', 'x', 'x', '[]', '[]', 'decided',
               'approved', ?4, ?4, ?4, '{"kind":"docker","network":false,"folder":"/x"}', 'x')`,
          )
          .run(id, agentId, runId, at)
        db.sqlite
          .prepare('INSERT INTO score_grants VALUES (?, ?, ?, ?, ?, NULL)')
          .run(id, agentId, sessionId, id, at)
      }
  }
  const left = (where: Parameters<typeof endGrants>[1]) => {
    reset()
    db.tx((sqlite) => endGrants(sqlite, where, LATER))
    return rows(
      db,
      'SELECT approval_id AS id FROM score_grants WHERE ended_at IS NULL ORDER BY 1',
    ).map((row) => row['id'])
  }
  expect(left({ agentId: 'builder' })).toEqual(['c0', 'c1'])
  expect(left({ jobId: runs[2]!.jobId })).toEqual(['a0', 'a1', 'b0', 'b1'])
  expect(left({ agentId: 'builder', sessionId: 's-1', since: LATER })).toEqual([
    'a0',
    'b0',
    'b1',
    'c0',
    'c1',
  ])
})
