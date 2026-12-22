import { expect, test } from 'vitest'
import { approvalView, readApprovalRow, readDelivery } from '../../src/domain/approval-store.ts'
import { insertScoreApproval, mutate } from '../../src/domain/approval-writes.ts'
import { addOverride } from '../../src/domain/team-rules.ts'
import { take } from '../../src/runtimes/score/tools/allowed.ts'
import { APPROVAL_WAIT_MS } from '../../src/runtimes/score/tools/limits.ts'
import { insertRow } from '../db-helpers.ts'
import { AT, copyOf, engineSuite, rows } from './engine-helpers.ts'
import { DANGEROUS, DOCKER, gateOn, MCP, openRun, tick, type GateWorld } from './gate-helpers.ts'

engineSuite()

const NOT_ALLOWED = { do: 'refused', text: "The person didn't allow this." }
const runStatus = (world: GateWorld) => rows(world.db, 'SELECT status FROM runs')[0]!['status']

test('a call that needs no card starts at once, with a row', async () => {
  const world = gateOn()
  const run = openRun(world.db, 'r')
  expect(await world.shell(run, 'ls')).toMatchObject({
    do: 'run',
    allowed: { runId: 'r', agentId: 'builder', requestId: 'r:1:1', place: DOCKER },
  })
  expect(world.toolRows()).toMatchObject([
    { request_id: 'r:1:1', step: 1, call: 1, tool: 'shell', allowed_by: 'table', state: 'started' },
  ])
  world.gate.ended('r:1:1', 'ok')
  world.gate.ended('r:1:1', 'error')
  expect(world.toolRows()).toMatchObject([{ state: 'ok' }])
  expect([world.cards(), world.log]).toEqual([[], []])
})

test('a dangerous command waits for the card, and “once” starts it once', async () => {
  const world = gateOn()
  const run = openRun(world.db, 'r')
  const asked = world.shell(run, DANGEROUS)
  await tick()
  expect([world.gate.waiting('r'), world.gate.waiting('other'), runStatus(world)]).toEqual([
    true,
    false,
    'waiting_for_approval',
  ])
  const [card] = world.cards()
  const row = readApprovalRow(world.db.sqlite, String(card!['id']))!
  expect(row.choices).toEqual(['once', 'session', 'deny'])
  expect(approvalView(world.db.sqlite, row, { now: world.clock.now() })).toMatchObject({
    actionable: true,
    title: 'Run a command in the sandbox',
    command: DANGEROUS,
    sandbox: { kind: 'docker', network: false, folder: DOCKER.folder },
  })
  expect(Date.parse(row.expires_at!) - world.clock.now()).toBe(APPROVAL_WAIT_MS)
  expect(world.started).toEqual([])
  expect(await world.answer('once')).toBe(true)
  expect(await asked).toMatchObject({ do: 'run' })
  expect(world.log).toEqual(['paused r', 'resumed r'])
  expect([world.gate.waiting('r'), runStatus(world)]).toEqual([false, 'running'])
  expect(world.toolRows()).toMatchObject([{ allowed_by: 'approval', approval_id: row.id }])
  // The same request again, and the same command in the next step.
  expect(await world.shell(run, DANGEROUS)).toMatchObject({ do: 'refused' })
  void world.shell(run, DANGEROUS, 2)
  await tick()
  expect(world.cards()).toHaveLength(2)
  expect(world.started).toEqual(['r:1:1'])
})

test('“Don’t” and an hour without an answer are refusals, and the turn gets its place back', async () => {
  const world = gateOn()
  const run = openRun(world.db, 'r')
  const denied = world.shell(run, DANGEROUS)
  await world.answer('deny')
  expect(await denied).toEqual(NOT_ALLOWED)
  const late = world.shell(run, DANGEROUS, 2)
  await tick()
  expect(world.clock.step()).toBe(true)
  expect(await late).toEqual({
    do: 'refused',
    text: "Nobody answered within an hour, so this wasn't allowed.",
  })
  expect(world.cards().map((card) => card['status'])).toEqual(['denied', 'expired'])
  expect(await world.answer('once')).toBe(false)
  expect(world.log.filter((line) => line === 'resumed r')).toHaveLength(2)
  expect([runStatus(world), world.toolRows()]).toEqual(['running', []])
  // Neither starts another way once the settings are looser.
  world.setMode('off')
  expect(await world.shell(run, DANGEROUS)).toMatchObject({ do: 'refused' })
  expect(world.toolRows()).toEqual([])
})

test('an answer that is committed before the timer’s close wins', async () => {
  const world = gateOn()
  const asked = world.shell(openRun(world.db, 'r'), DANGEROUS)
  await tick()
  const id = String(world.cards()[0]!['id'])
  await world.decide(id, 'once')
  const delivered = world.outbox.runOnce()
  world.clock.time += APPROVAL_WAIT_MS - 1
  await delivered
  world.clock.step()
  expect(await asked).toMatchObject({ do: 'run' })
})

test('Stop: no start after it, whether the call waits for the person or for a place', async () => {
  for (const how of ['close', 'signal'] as const)
    for (const when of ['person', 'place'] as const) {
      const place = Promise.withResolvers<void>()
      const world = gateOn(undefined, { resume: () => place.promise })
      const stop = new AbortController()
      const asked = world.shell(openRun(world.db, 'r'), DANGEROUS, 1, stop.signal)
      await tick()
      if (when === 'place') await world.answer('once')
      if (how === 'close') world.gate.close('r')
      else stop.abort()
      if (when === 'person') await world.answer('once')
      place.resolve()
      expect(await asked, `${how} ${when}`).toEqual({ do: 'stopped' })
      expect(world.toolRows()).toEqual([])
      if (how === 'close')
        expect(await world.shell({ ...openRun(world.db, 'q'), runId: 'r' }, 'ls', 2)).toEqual({
          do: 'stopped',
        })
    }
})

test('a place that can’t be had again is the caller’s error, never a start', async () => {
  const world = gateOn(undefined, { resume: () => Promise.reject(new Error('no place')) })
  const asked = world.shell(openRun(world.db, 'r'), DANGEROUS)
  void asked.catch(() => undefined)
  await world.answer('once')
  await expect(asked).rejects.toThrow('no place')
  expect(world.toolRows()).toEqual([])
})

test('the process dies between the answer and the start: nothing runs afterwards', async () => {
  const world = gateOn(undefined, { resume: () => new Promise(() => undefined) })
  void world.shell(openRun(world.db, 'r'), DANGEROUS)
  await world.answer('once')
  expect(world.cards()).toMatchObject([{ status: 'approved' }])
  const next = gateOn(copyOf(world.db))
  await next.outbox.start()
  await tick()
  expect(next.toolRows()).toEqual([])
  const run = { runId: 'r', agentId: 'builder', sessionId: 's-1', jobId: '' }
  run.jobId = String(rows(next.db, 'SELECT job_id FROM score_sessions')[0]!['job_id'])
  expect(await next.shell(run, DANGEROUS)).toMatchObject({ do: 'refused' })
  expect(next.toolRows()).toEqual([])
  await next.outbox.stop()
})

test('it dies after the start: the row says a tool may have run, and it isn’t started again', async () => {
  const world = gateOn()
  const run = openRun(world.db, 'r')
  await world.shell(run, 'ls')
  const next = gateOn(copyOf(world.db))
  expect(next.toolRows()).toMatchObject([{ state: 'started' }])
  expect(await next.shell(run, 'ls')).toMatchObject({ do: 'refused' })
  next.gate.ended('r:1:1', 'unknown')
  expect(next.toolRows()).toMatchObject([{ state: 'unknown' }])
})

test('an answer that was on its way when the server ended is not sent again', async () => {
  const world = gateOn()
  void world.shell(openRun(world.db, 'r'), DANGEROUS)
  await tick()
  const id = String(world.cards()[0]!['id'])
  await world.decide(id, 'once')
  world.db.sqlite.exec("UPDATE approval_deliveries SET state = 'delivering'")
  const next = gateOn(copyOf(world.db))
  const sent: unknown[] = []
  next.engine.deliver = (req) => Promise.resolve(void sent.push(req)).then(() => 'applied')
  await next.outbox.start()
  await tick()
  await next.outbox.stop()
  expect(sent).toEqual([])
  expect(readDelivery(next.db.sqlite, id)!.state).toBe('not_pending')
  expect(readApprovalRow(next.db.sqlite, id)!.decision_choice).toBeNull()
})

test('`answered` takes an answer only for exactly the request that waits', async () => {
  const world = gateOn()
  void world.shell(openRun(world.db, 'r'), DANGEROUS)
  await tick()
  const approvalId = String(world.cards()[0]!['id'])
  // The same command asked by another run: its own card, with the same digest.
  void world.shell(openRun(world.db, 'q', 'builder', 's-2'), DANGEROUS)
  await tick()
  const twin = String(world.cards()[1]!['id'])
  const exact = { approvalId, runId: 'r', requestId: 'r:1:1', choice: 'once' as const }
  for (const other of [
    { approvalId: 'x' },
    { approvalId: twin },
    { runId: 'x' },
    { runId: null },
    { requestId: 'r:1:2' },
    { choice: 'always' as const },
  ])
    expect(world.gate.answered({ ...exact, ...other }), JSON.stringify(other)).toBe('not_pending')
  expect(world.gate.answered(exact)).toBe('applied')
  world.db.sqlite.prepare('UPDATE approvals SET command_digest = ?').run('b'.repeat(64))
  expect(world.gate.answered(exact)).toBe('not_pending')
  world.gate.close('r')
  expect(world.gate.answered(exact)).toBe('not_pending')
})

test('a call that can’t be checked is refused, and never becomes a card', async () => {
  const world = gateOn(undefined, {
    ownRight: () => {
      throw new Error('broken')
    },
  })
  const run = openRun(world.db, 'r')
  const long = `${DANGEROUS} ${'x'.repeat(3000)}`
  const unchecked = "Score couldn't check this call, so it didn't run it."
  for (const [name, args, text] of [
    ['nothing', {}, 'There is no tool with this name.'],
    ['shell', { command: 1 }, '`command` must be text.'],
    ['shell', { command: long }, expect.stringContaining('too long to show')],
    ['orch_start', {}, unchecked],
  ] as const)
    expect(await world.ask(run, name, args), name).toEqual({ do: 'refused', text })
  const over = { requestId: 'r:9:9' }
  expect(await world.ask(run, 'shell', { command: 'ls' }, { over })).toEqual({
    do: 'refused',
    text: unchecked,
  })
  expect([world.cards(), world.toolRows()]).toEqual([[], []])
})

test('the card’s row refuses a text that redacting or cutting would change', () => {
  const { db } = copyOf()
  openRun(db, 'r')
  const good = {
    ...{ id: 'a', agentId: 'builder', runId: 'r', requestId: 'r:1:1', digest: 'a'.repeat(64) },
    ...{
      command: 'ls',
      description: 'List',
      grant: 'Exactly this',
      place: DOCKER,
      patternKeys: [],
    },
    ...{ createdAt: AT, expiresAt: AT },
  }
  const put = (over: object) => () =>
    db.tx((sqlite) =>
      mutate(sqlite, AT, {}, () => insertScoreApproval(sqlite, { ...good, ...over })),
    )
  for (const field of ['command', 'description', 'grant'])
    for (const text of ['x'.repeat(2049), 'curl -H "Authorization: Bearer abcdef0123456789abcdef"'])
      expect(put({ [field]: text }), field).toThrow('would not show')
  expect(rows(db, 'SELECT * FROM approvals')).toEqual([])
  put({})()
  expect(rows(db, 'SELECT id FROM approvals')).toEqual([{ id: 'a' }])
})

test('AGENTS.md: one fixed read, for an open run in its own place', () => {
  const world = gateOn()
  const run = { ...openRun(world.db, 'r'), place: DOCKER }
  const allowed = world.gate.allowRulesRead(run)
  expect(take(allowed)).toMatchObject({ tool: 'read_file', path: 'AGENTS.md' })
  expect(() => take(allowed)).toThrow()
  expect(() => world.gate.allowRulesRead({ ...run, place: { ...DOCKER, network: true } })).toThrow()
  expect(() => world.gate.allowRulesRead({ ...run, agentId: 'lead' })).toThrow()
  world.gate.close('r')
  expect(() => world.gate.allowRulesRead(run)).toThrow()
})

test('an MCP tool asks by its level, its tick, and what the model was shown', async () => {
  const world = gateOn()
  const { db } = world
  const run = openRun(db, 'r')
  let step = 0
  const use = () => world.ask(run, 'mcp_files_list', {}, { step: (step += 1) })
  expect(await use()).toMatchObject({ do: 'refused' })
  const { serverId, address: url, name, toolDigest } = MCP
  const { origin } = new URL(url)
  const times = { created_at: AT, updated_at: AT }
  insertRow(db.sqlite, 'mcp_servers', { id: serverId, label: 'x', url, origin, ...times })
  insertRow(db.sqlite, 'mcp_server_tools', {
    ...{ server_id: serverId, name, input_schema: '{}', digest: toolDigest, level: 'run' },
    seen_at: AT,
  })
  expect(await use()).toEqual({ do: 'refused', text: "This tool isn't available to you." })
  insertRow(db.sqlite, 'mcp_server_agents', { server_id: serverId, agent_id: 'builder' })
  expect(await use()).toMatchObject({ do: 'run' })
  for (const [change, back] of [
    [`digest = '${'d'.repeat(64)}'`, `digest = '${toolDigest}'`],
    [`gone_at = '${AT}'`, 'gone_at = NULL'],
    ["level = 'off'", "level = 'ask'"],
  ]) {
    db.sqlite.exec(`UPDATE mcp_server_tools SET ${change}`)
    expect(await use(), change).toMatchObject({ do: 'refused' })
    db.sqlite.exec(`UPDATE mcp_server_tools SET ${back}`)
  }
  const asked = use()
  await world.answer('session')
  expect(await asked).toMatchObject({ do: 'run' })
  expect(await use()).toMatchObject({ do: 'run' })
  expect(world.toolRows().map((row) => row['allowed_by'])).toEqual(['profile', 'approval', 'grant'])
  db.sqlite.exec(
    "UPDATE mcp_servers SET url = 'https://other.example/mcp', origin = 'https://other.example'",
  )
  expect(await use()).toMatchObject({ do: 'refused' })
  // Another path of the same host is another address too, whether or not somebody ended the grant.
  db.sqlite.exec(`UPDATE mcp_servers SET url = '${origin}/other', origin = '${origin}'`)
  expect(await use()).toMatchObject({ do: 'refused' })
  db.sqlite.exec(`UPDATE mcp_servers SET url = '${url}'`)
  expect(await use()).toMatchObject({ do: 'run' })
  db.sqlite.exec(`UPDATE mcp_servers SET removed_at = '${AT}'`)
  expect(await use()).toMatchObject({ do: 'refused' })
})

test('an agent’s own rules count: a “go ahead” taken back asks, a Never of its own blocks', async () => {
  const world = gateOn()
  const run = openRun(world.db, 'r')
  const reset = 'git reset --hard'
  const key = 'git reset --hard (destroys uncommitted changes)'
  world.setMode('manual', [], [key])
  expect(await world.shell(run, reset)).toMatchObject({ do: 'run' })
  world.db.tx((sqlite) => addOverride(sqlite, 'builder', 'without_go_ahead', key, AT))
  const asked = world.shell(run, reset, 2)
  await world.answer('deny')
  expect(await asked).toEqual(NOT_ALLOWED)
  world.db.tx((sqlite) => addOverride(sqlite, 'builder', 'extra_never', 'ls*', AT))
  expect(await world.shell(run, 'ls', 3)).toMatchObject({ do: 'refused' })
})
