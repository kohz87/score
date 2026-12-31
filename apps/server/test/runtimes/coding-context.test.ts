import {
  ChatShorteningsSchema,
  SessionContextSnapshotSchema,
  StreamEventSchema,
  type SessionCompacted,
} from '@score/contract'
import { expect, test, vi } from 'vitest'
import { defaultJobId } from '../../src/domain/job-sessions.ts'
import {
  addAgent,
  boot,
  calls,
  coding,
  db,
  finished,
  makeRoom,
  rebootWith,
  replies,
  request,
  roomId,
  runs,
  say,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'

// How full a Claude Code agent's chat is, and "Compact now": the real runtime and routes with a made-up program
// (fixtures/coding/fake-context.mjs).

setupCodingRuntime()

const jobId = () => defaultJobId(db.sqlite, roomId)!
const context = async (agent = 'coder') => {
  const said = await request(
    'GET',
    `/api/agents/${agent}/sessions/score-${roomId}-${agent}/context`,
  )
  expect(said.statusCode, said.body).toBe(200)
  return SessionContextSnapshotSchema.parse(said.json())
}
const shortenings = async () => {
  const said = await request('GET', `/api/rooms/${roomId}/shortenings`)
  return ChatShorteningsSchema.parse(said.json()).items
}
const compact = (keep?: string, agent = 'coder') =>
  request(
    'POST',
    `/api/agents/${agent}/sessions/score-${roomId}-${agent}/compact`,
    keep ? { keep } : {},
  )
const answers = (): SessionCompacted[] =>
  db.sqlite
    .prepare("SELECT seq, ts, type, data FROM events WHERE type = 'session.compacted' ORDER BY seq")
    .all()
    .map((row) => StreamEventSchema.parse({ ...row, data: JSON.parse(String(row['data'])) }))
    .flatMap((event) => (event.type === 'session.compacted' ? [event.data] : []))
async function answered(keep?: string): Promise<SessionCompacted> {
  const said = await compact(keep)
  expect(said.statusCode, said.body).toBe(202)
  const { commandId } = said.json() as { commandId: string }
  return vi.waitFor(
    () => {
      const found = answers().find((event) => event.commandId === commandId)
      expect(found).toBeDefined()
      return found!
    },
    { timeout: 15_000, interval: 20 },
  )
}
async function chat(message = '@coder [size:248000] Which colours are on the first page?') {
  await addAgent()
  await makeRoom()
  await say(message)
  await finished()
}

test('not known before the first reply; then the size of its last message, of 400,000, also after a restart', async () => {
  await addAgent()
  await makeRoom()
  expect(await context()).toMatchObject({ used: null, now: null })
  await say('@coder [size:248000] Which colours are on the first page?')
  await finished()
  const full = { window: 400_000, used: 248_000, autoCompactAt: 367_000, now: null }
  expect(await context()).toMatchObject(full)
  await rebootWith({})
  expect(await context()).toMatchObject(full)
})

test('Compact now: a run of its own without a message, the size before and after, and the words go with it', async () => {
  await chat()
  const [messages, turns] = ['messages', 'message_runs'].map((table) =>
    db.sqlite.prepare(`SELECT * FROM ${table}`).all(),
  )
  const done = await answered(' the colours\nwe chose ')
  expect(done).toMatchObject({
    ...{ status: 'compacted', memoryNote: null, before: null, after: null },
    shortening: {
      byYou: true,
      before: 62,
      after: 18,
      hasSummary: true,
      messageId: null,
      textAt: null,
    },
  })
  expect(
    calls()
      .map((call) => call.prompt)
      .slice(-2),
  ).toEqual(['/compact the colours we chose', '/context'])
  for (const { args } of calls().slice(-2)) {
    expect(args.join(' ')).toContain('--tools Read,Grep,Glob')
    expect(args[args.indexOf('--resume') + 1]).toBe(runs()[0]!.session_id)
  }
  expect(await context()).toMatchObject({ window: 400_000, used: 72_000, now: null })
  const [line] = await shortenings()
  expect(line).toEqual(done.shortening)
  const kept = await request('GET', `/api/shortenings/${line!.id}`)
  expect((kept.json() as { summary: string }).summary).toContain('Keep: the colours we chose')
  // Its use is counted, and the chat shows nothing of the run.
  expect(runs()).toMatchObject([
    { status: 'completed' },
    { status: 'completed', cost_kind: 'estimated' },
  ])
  expect(runs()[1]!.cost_usd).toBeGreaterThan(0)
  expect(
    ['messages', 'message_runs'].map((table) => db.sqlite.prepare(`SELECT * FROM ${table}`).all()),
  ).toEqual([messages, turns])
  // The size still holds after a restart: no turn came after it.
  await rebootWith({})
  expect(await context()).toMatchObject({ used: 72_000 })
})

test('a short chat has nothing to compact; a refusal has the program’s words; neither makes a line or loses the size', async () => {
  await chat()
  expect(await answered('[short]')).toMatchObject({ status: 'nothing' })
  const refused = await answered('[refused]')
  expect(refused).toMatchObject({
    status: 'failed',
    reason: 'compact_failed',
    said: 'Error during compaction',
  })
  expect(refused.why).toBeUndefined()
  expect(await shortenings()).toEqual([])
  expect(await context()).toMatchObject({ used: 248_000, now: null })
  // Zeros in between don't make the next turn pay for the whole session once more.
  await say('@coder [size:250000] And the second?')
  await finished(4)
  expect(runs()[3]!.cost_usd).toBeLessThan(0.0005)
})

test('it can be stopped, a message written meanwhile waits for it, and nothing was shortened', async () => {
  await chat()
  const said = await compact('[slow]')
  expect(said.statusCode).toBe(202)
  await vi.waitFor(() => expect(runs()[1]?.status).toBe('running'), { timeout: 10_000 })
  expect(await context()).toMatchObject({ now: 'compacting', used: 248_000 })
  expect((await compact()).statusCode).toBe(409)
  await say('@coder [size:250000] And the second?')
  await vi.waitFor(() => expect(calls().at(-1)!.prompt).toBe('/compact [slow]'))
  expect(runs()).toHaveLength(2)
  expect((await request('POST', `/api/jobs/${jobId()}/stop`)).statusCode).toBe(200)
  await vi.waitFor(() => expect(answers()).toHaveLength(1), { timeout: 10_000 })
  expect(answers()[0]).toMatchObject({ status: 'failed', stopped: true })
  expect(runs()[1]!.status).toBe('cancelled')
  expect(await shortenings()).toEqual([])
  expect(await context()).toMatchObject({ now: null, used: 248_000 })
})

test('a message written while it sums up is answered afterwards, in the same session', async () => {
  await chat()
  process.env['SCORE_CODING_FAKE_COMPACT_MS'] = '700'
  try {
    expect((await compact()).statusCode).toBe(202)
    await say('@coder [size:90000] And the second?')
    await finished(3)
  } finally {
    delete process.env['SCORE_CODING_FAKE_COMPACT_MS']
  }
  expect(calls().map((call) => call.prompt.split(' ')[0])).toEqual(
    ['@coder', '/compact', '/context', '@coder'].map((word) =>
      word === '@coder' ? (expect.any(String) as string) : word,
    ),
  )
  expect(runs()[2]!.session_id).toBe(runs()[0]!.session_id)
  expect(await context()).toMatchObject({ used: 90_000 })
})

test('while it works anywhere it can’t be compacted, and the page is told so', async () => {
  await chat()
  const first = roomId
  await makeRoom()
  await say('@coder [fixture:slow] Take your time')
  await vi.waitFor(() => expect(runs()[1]?.status).toBe('running'), { timeout: 10_000 })
  const said = await request('GET', `/api/agents/coder/sessions/score-${first}-coder/context`)
  expect(said.json()).toMatchObject({ now: 'working', used: 248_000 })
  const refused = await request(
    'POST',
    `/api/agents/coder/sessions/score-${first}-coder/compact`,
    {},
  )
  expect([refused.statusCode, refused.json().error.code]).toEqual([409, 'session_busy'])
  await coding.stopRun({ agentId: 'coder', runId: runs()[1]!.id })
})

test('it shortens by itself in the middle of a reply: the place in the text, and both sizes', async () => {
  await chat('@coder [size:364000] [shortens] Go through the whole form.')
  const [reply] = replies()
  const text = reply!.parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join('')
  const [line] = await shortenings()
  expect(line).toMatchObject({
    byYou: false,
    before: 91,
    after: 22,
    hasSummary: true,
    messageId: reply!.id,
  })
  expect(text.slice(line!.textAt!).trim()).toMatch(/^The form has four pages/)
  // No part, no text of it stands in the message itself: an older Score reads this chat too.
  expect(reply!.parts.map((part) => part.kind)).not.toContain('shortened')
  expect(JSON.stringify(reply)).not.toContain('kestrel')
  expect(answers().every((event) => event.commandId.startsWith('shortened:'))).toBe(true)
  expect(answers()).not.toHaveLength(0)
  expect(await context()).toMatchObject({ used: 88_000 })
})

test('after a turn of an older Score, and with another session of the program, it is not known until the next reply', async () => {
  await chat()
  await say('@coder [size:250000] And the second?')
  await finished(2)
  expect((await context()).used).toBe(250_000)
  // As an older Score leaves it: the turn is there, and nothing was told of it.
  db.sqlite.prepare('UPDATE coding_context SET run_id = ?').run(runs()[0]!.id)
  expect((await context()).used).toBeNull()
  await say('@coder [size:252000] And the third?')
  await finished(3)
  expect((await context()).used).toBe(252_000)
  db.sqlite.prepare("UPDATE coding_sessions SET session_id = 'another'").run()
  expect((await context()).used).toBeNull()
})

test('Codex doesn’t tell it and can’t be asked', async () => {
  await addAgent({ id: 'dex', name: 'Dex', runtime: 'codex' })
  await makeRoom()
  await say('@dex Hello')
  await finished()
  expect(await context('dex')).toMatchObject({ used: null, now: null })
  const refused = await compact(undefined, 'dex')
  expect([refused.statusCode, refused.json().error.code]).toEqual([409, 'unsupported'])
})

test('work that begins with the program’s own /compact isn’t started, and says what to do instead', async () => {
  await addAgent()
  await coding.startRun({ agentId: 'coder', input: '/compact now', turnId: 'by-a-schedule' })
  await finished()
  expect(runs()[0]).toMatchObject({
    status: 'failed',
    error: expect.stringContaining('/compress') as string,
  })
  expect(() => calls()).toThrow()
  // In a chat Score's own words stand in front: there it is a message like any other.
  await makeRoom()
  await say('@coder /compact now')
  await finished(2)
  expect(runs()[1]!.status).toBe('completed')
})

test('a crash while it sums up: the run is over at the next start, and the chat goes on as it was', async () => {
  await chat()
  await compact('[slow]')
  await vi.waitFor(() => expect(runs()[1]?.status).toBe('running'), { timeout: 10_000 })
  await rebootWith({})
  expect(await coding.recover()).toBe(0)
  expect(runs()[1]!.status).toBe('interrupted')
  expect(await context()).toMatchObject({ now: null, used: 248_000 })
  await boot()
})

test('deleting the room deletes what was kept of its chats', async () => {
  await chat()
  await answered()
  const room = (await request('GET', '/api/rooms')).json() as {
    rooms: { id: string; name: string }[]
  }
  const { name } = room.rooms.find((one) => one.id === roomId)!
  expect((await request('DELETE', `/api/rooms/${roomId}`, { confirm: name })).statusCode).toBe(204)
  for (const table of ['coding_context', 'coding_shortenings', 'coding_compactions'])
    expect(db.sqlite.prepare(`SELECT * FROM ${table}`).all(), table).toEqual([])
})
