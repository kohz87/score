import { performance } from 'node:perf_hooks'
import { expect, test } from 'vitest'
import { createJob } from '../../src/domain/exchanges/job-store.ts'
import { rewindScoreSession } from '../../src/runtimes/score/rewind.ts'
import { addEntry } from '../../src/runtimes/score/transcript.ts'
import { insertRow } from '../db-helpers.ts'
import { AT, copyOf, engineSuite, rows } from './engine-helpers.ts'
import { DANGEROUS, gateOn, tick } from './gate-helpers.ts'
import { chatOn, withoutMarks, type Chat } from './rewind-helpers.ts'

engineSuite()

const MISMATCH = { status: 'skipped', reason: 'turn_count_mismatch' }
/** What the chat asks for when it goes back to that message. */
const askOf = (chat: Chat, id: string) => {
  const { turns, sinceMs } = chat.db.read((sqlite) => chat.scopeOf(sqlite, id))
  return { turns, sinceMs }
}
const live = (chat: Chat) =>
  chat.marks().flatMap((row) => (row['rewound_at'] === null ? [Number(row['seq'])] : []))
async function three(where?: Parameters<typeof chatOn>[1], made = copyOf()): Promise<Chat> {
  const chat = chatOn(made, where)
  for (const id of ['m1', 'm2', 'm3']) await chat.turn(id)
  return chat
}

test('two rewinds in a row, the second to the very first message', async () => {
  const chat = await three()
  expect(chat.rewind({ ...askOf(chat, 'm3'), dryRun: true })).toEqual({ status: 'ready' })
  chat.undo('m3')
  expect(live(chat)).toEqual([1, 2, 3, 4])
  chat.undo('m1')
  expect(live(chat)).toEqual([])
  expect(new Set(chat.marks().map((row) => row['rewound_at'])).size).toBe(2)
})

test('the same rewind sent twice never cuts deeper', async () => {
  const chat = await three()
  const { turns, sinceMs } = askOf(chat, 'm3')
  chat.undo('m3')
  const after = chat.marks()
  // The chat has forgotten the turn by now, so nothing is counted, whatever is asked.
  for (const asked of [turns, 0]) expect(chat.rewind({ turns: asked, sinceMs })).toEqual(MISMATCH)
  expect(chat.marks()).toEqual(after)
})

test('an agent without a session here', () => {
  const chat = chatOn(copyOf())
  expect(chat.rewind({ turns: 1, sinceMs: 0 })).toEqual({ status: 'skipped', reason: 'no_session' })
})

test('a rewind that was committed before a crash, and not yet noted by the chat, is answered again', async () => {
  const chat = await three()
  const ask = askOf(chat, 'm2')
  const done = chat.rewind(ask)
  expect(done).toEqual({ status: 'rewound', turnsUndone: 2, rewoundCount: 4 })
  const after = chat.marks()
  // The route asks first whether it can; then it does it.
  expect(chat.rewind({ ...ask, dryRun: true })).toEqual({ status: 'ready' })
  expect(chat.rewind(ask)).toEqual(done)
  expect(chat.marks()).toEqual(after)
})

test('after such a crash the person can also go on, or go back further', async () => {
  const further = await three()
  further.undo('m3', 'then on')
  further.undo('m2')
  expect(live(further)).toEqual([1, 2])

  const on = await three()
  on.undo('m3', 'then on')
  await on.turn('m4')
  expect(on.rewind(askOf(on, 'm3'))).toEqual({
    ...{ status: 'rewound', turnsUndone: 2, rewoundCount: 4 },
  })
  expect(live(on)).toEqual([1, 2, 3, 4])
})

test('two agents in one room: only the one that is asked goes back', async () => {
  const made = copyOf()
  const roomId = 'both'
  insertRow(made.db.sqlite, 'rooms', {
    ...{ id: roomId, name: 'Both', kind: 'room', lead_agent_id: 'lead' },
    ...{ members: '["lead","builder"]', created_at: AT, updated_at: AT },
  })
  const lead = await three({ agentId: 'lead', roomId }, made)
  const builder = chatOn(made, { roomId, seconds: 100 })
  await builder.turn('b1')
  await builder.turn('b2')
  const leads = lead.marks()
  builder.undo('b1')
  expect(live(builder)).toEqual([])
  expect(lead.marks()).toEqual(leads)
})

test('a job has a session of its own: the other sessions of the agent stay', async () => {
  const made = copyOf()
  const first = await three({}, made)
  const { job } = made.db.tx((sqlite) => createJob(sqlite, 'direct-builder', 'Work', AT))
  const own = chatOn(made, { jobId: job.id, seconds: 100 })
  expect(own.sessionId).not.toBe(first.sessionId)
  await own.turn('j1')
  await own.turn('j2')
  own.undo('j2')
  expect([live(own), live(first)]).toEqual([[1, 2], [1, 2, 3, 4, 5, 6]]) // prettier-ignore
  own.undo('j1')
  // The older message of the default thread; the job's turns are later and aren't touched by it.
  first.undo('m3')
  expect([live(own), live(first)]).toEqual([[], [1, 2, 3, 4]])
})

test('a turn that started late is undone by the time of its reply, not of its message', async () => {
  const chat = chatOn(copyOf())
  await chat.turn('m1')
  chat.say('m2')
  chat.say('m3')
  await chat.answer('m2')
  await chat.answer('m3')
  expect(askOf(chat, 'm3').turns).toBe(2)
  chat.undo('m3')
  expect(live(chat)).toEqual([1, 2])
})

test('a turn the chat doesn’t know, one that is still open, and a clock that was set back: nothing is marked', async () => {
  const lost = await three()
  const ask = askOf(lost, 'm2')
  lost.db.sqlite.exec("DELETE FROM message_runs WHERE parent_message_id = 'm3'")
  const open = await three()
  open.db.sqlite.exec("UPDATE message_runs SET state = 'active' WHERE parent_message_id = 'm3'")
  // The chat shows the last turn as older than the message, so it would keep it.
  const back = await three()
  back.db.sqlite.exec(
    `UPDATE messages SET created_at = '${AT}' WHERE id = (SELECT message_id FROM message_runs WHERE parent_message_id = 'm3')`,
  )
  const asks = [[lost, ask], [open, askOf(open, 'm2')], [back, askOf(back, 'm2')]] as const // prettier-ignore
  for (const [chat, asked] of asks) {
    const before = withoutMarks(chat.db)
    expect(chat.rewind(asked)).toEqual(MISMATCH)
    expect(withoutMarks(chat.db)).toEqual(before)
    expect(live(chat)).toEqual([1, 2, 3, 4, 5, 6])
  }
  expect(askOf(back, 'm2').turns).toBe(1)
})

test('“for this session” given in an undone turn is gone, one given before stays', async () => {
  const world = gateOn()
  const chat = chatOn(world)
  const grantIn = async (id: string, command: string) => {
    await chat.turn(id)
    const [last] = rows(chat.db, 'SELECT MAX(created_at) AS at FROM score_entries')
    world.clock.time = Date.parse(String(last!['at']))
    const { sessionId, jobId } = chat
    const run = { runId: `run-builder-${id}`, agentId: 'builder', sessionId, jobId }
    chat.db.sqlite.prepare("UPDATE runs SET status = 'running' WHERE id = ?").run(run.runId)
    const asked = world.shell(run, command, 9)
    await world.answer('session')
    expect(await asked).toMatchObject({ do: 'run' })
    return run
  }
  const second = 'git reset --hard'
  await grantIn('m1', DANGEROUS)
  const run = await grantIn('m2', second)
  chat.undo('m2')
  expect(rows(chat.db, 'SELECT ended_at IS NULL AS live FROM score_grants ORDER BY created_at')).toEqual([{ live: 1 }, { live: 0 }]) // prettier-ignore
  expect(await world.shell(run, DANGEROUS, 20)).toMatchObject({ do: 'run' })
  const cards = world.cards().length
  void world.shell(run, second, 21)
  await tick()
  expect(world.cards()).toHaveLength(cards + 1)
})

test('5,000 entries', async () => {
  const chat = await three()
  const run = { agentId: 'builder', sessionId: chat.sessionId, runId: 'run-builder-m3' }
  const turnId = String(rows(chat.db, "SELECT turn_id FROM message_runs WHERE parent_message_id = 'm3'")[0]!['turn_id']) // prettier-ignore
  chat.db.tx((sqlite) => {
    for (let i = 0; i < 4994; i++)
      addEntry(
        sqlite,
        { ...run, turnId, role: 'assistant', text: 'x'.repeat(2000), step: i + 2 },
        AT,
      )
  })
  const ask = { ...run, ...askOf(chat, 'm2') }
  const started = performance.now()
  const done = chat.db.tx((sqlite) => rewindScoreSession(sqlite, ask, AT))
  const took = performance.now() - started
  expect(done).toEqual({ status: 'rewound', turnsUndone: 2, rewoundCount: 4998 })
  console.info(`rewind of 5,000 entries: ${took.toFixed(1)} ms`)
  expect(took).toBeLessThan(2000)
})
