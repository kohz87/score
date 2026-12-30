import { afterAll, beforeAll, expect, test } from 'vitest'
import { isBehindChange } from '../../src/domain/engine-change/points.ts'
import { sessionFor } from '../../src/domain/job-sessions.ts'
import { retryReply } from '../../src/domain/message-runs.ts'
import { deleteRoom } from '../../src/domain/room-delete.ts'
import { RoutingDispatcher } from '../../src/domain/routing-dispatch.ts'
import { setChatModel } from '../../src/domain/chat-models.ts'
import { changeEngine } from '../../src/domain/engine-change/apply.ts'
import { MODEL, withChangeWorld, type ChangeWorld } from './engine-change-helpers.ts'
import { NOW } from './engines-helpers.ts'
import { scoreCan } from './score-can.ts'

// RT.R3-13: what a change means for the chats: the recap, the sessions, a retry, and a crash.

let back: () => void
beforeAll(() => void (back = scoreCan(true)))
afterAll(() => back())

const ID = 'builder'
const HEAD = 'You worked on another engine then'
const team = { coders: [ID], writers: [] }
async function turn(world: ChangeWorld, room: string, text?: string, output?: string | null) {
  await world.ask(room, ID, text)
  await world.dispatcher.dispatch()
  const started = world.started.at(-1)!
  await world.finish(started.runId, output)
  return started
}

test('the recap says what was said, without keys and without what was hidden, once and also after a restart', async () => {
  await withChangeWorld(team, async (world) => {
    world.room('chat', [ID], 'direct')
    world.room('empty', [ID])
    const key = `ghp_${'a1B2'.repeat(9)}`
    await turn(world, 'chat', `The word is lantern, the key is ${key}`)
    await turn(world, 'chat', 'Forget the word umbrella')
    world.change(ID, 'score')
    world.db.sqlite
      .prepare("UPDATE messages SET deleted_at = ? WHERE parts LIKE '%umbrella%'")
      .run(NOW)
    // Queued, then the server stops before it could start.
    await world.ask('chat', ID, 'Which word?')
    await world.dispatcher.close()
    const next = new RoutingDispatcher(world.db, world.ingest, world.port, (e) =>
      world.errors.push(e),
    )
    await next.dispatch()
    const { input, runId } = world.started.at(-1)!
    expect(input).toContain(HEAD)
    expect(input).toContain('you: The word is lantern')
    expect(input).toContain('builder: Done.')
    expect(input).not.toContain(key)
    expect(input.slice(input.indexOf(HEAD))).not.toContain('umbrella')
    expect(input.slice(input.indexOf(HEAD))).not.toContain('Which word?')
    await world.finish(runId)
    await world.ask('chat', ID, 'And now?')
    await next.dispatch()
    expect(world.started.at(-1)!.input).not.toContain(HEAD)
    // A chat where nothing was said has nothing to tell.
    await world.finish(world.started.at(-1)!.runId)
    await world.ask('empty', ID)
    await next.dispatch()
    expect(world.started.at(-1)!.input).not.toContain(HEAD)
    expect(world.errors).toEqual([])
    await next.close()
  })
})

test('a turn that never started, or that Score’s own transcript leaves out, doesn’t use the recap up', async () => {
  await withChangeWorld(team, async (world) => {
    world.room('chat', [ID], 'direct')
    await turn(world, 'chat')
    world.change(ID, 'score')
    // Its input is frozen, but nothing takes it.
    const start = world.port.engines.engineFor
    world.port.engines.engineFor = () => {
      throw new Error('not now')
    }
    await world.ask('chat', ID)
    await world.dispatcher.dispatch()
    world.port.engines.engineFor = start
    const frozen = () =>
      world.db.sqlite
        .prepare("SELECT admission_input AS input FROM message_runs WHERE state = 'pending'")
        .get() as { input: string }
    expect(frozen().input).toContain(HEAD)
    world.db.sqlite.exec("UPDATE message_runs SET state = 'failed' WHERE state = 'pending'")
    expect((await turn(world, 'chat', 'Again', null)).input).toContain(HEAD)
    expect((await turn(world, 'chat', 'And again')).input).toContain(HEAD)
    expect((await turn(world, 'chat', 'Now you know')).input).not.toContain(HEAD)
  })
})

test('a rewind that takes back the turn with the recap gives the next one a recap again', async () => {
  await withChangeWorld({ coders: [], writers: [ID] }, async (world) => {
    world.room('chat', [ID], 'direct')
    await turn(world, 'chat')
    world.change(ID, 'codex')
    const first = await turn(world, 'chat')
    expect(first.input).toContain(HEAD)
    // The rewind drops the program's session; a turn since then made a new one.
    world.db.sqlite
      .prepare('UPDATE messages SET deleted_at = ? WHERE id IN (?, ?)')
      .run(NOW, `reply:${first.turnId}`, 'm2')
    expect((await turn(world, 'chat')).input).toContain(HEAD)
    expect((await turn(world, 'chat')).input).not.toContain(HEAD)
  })
})

test('a retry of an older reply is a new turn of the new engine: no model, no words of the old one', async () => {
  await withChangeWorld(team, async (world) => {
    const { sqlite } = world.db
    world.room('chat', [ID], 'direct')
    setChatModel(
      sqlite,
      'chat',
      ID,
      { model: 'gpt-made-up', provider: null, label: 'Made up' },
      NOW,
    )
    const old = await turn(world, 'chat')
    expect(old.model).toBe('gpt-made-up')
    world.change(ID, 'score')
    expect(sqlite.prepare('SELECT * FROM chat_models').all()).toEqual([])
    sqlite.exec("UPDATE message_runs SET admission_input = 'words for Codex only'")
    retryReply(sqlite, 'chat', `reply:${old.turnId}`, 'again', new Date().toISOString())
    await world.dispatcher.dispatch()
    const retried = world.started.at(-1)!
    expect(retried).toMatchObject({ engine: 'score', model: undefined })
    expect(retried.input).toContain('Question 1')
    expect(retried.input).not.toContain('words for Codex only')
  })
})

test('a chat that went on with a session from outside gets one of its own', async () => {
  await withChangeWorld(team, async (world) => {
    const { sqlite } = world.db
    world.room('chat', [ID], 'direct')
    await turn(world, 'chat')
    sqlite
      .prepare(
        "INSERT INTO room_sessions (room_id, agent_id, session_id, mode) VALUES ('chat', ?, 'outside-1', 'same_session')",
      )
      .run(ID)
    const session = () => sessionFor(sqlite, { roomId: 'chat', jobId: null, agentId: ID })
    expect(session()).toBe('outside-1')
    world.change(ID, 'score')
    expect(session()).toBe(`score-chat-${ID}`)
    expect((await turn(world, 'chat')).input).toContain(HEAD)
  })
})

test('only what was there before the change is behind it, however close in time, and the room can go', async () => {
  await withChangeWorld(team, async (world) => {
    const { sqlite } = world.db
    world.room('chat', [ID])
    await turn(world, 'chat')
    world.change(ID, 'score')
    await turn(world, 'chat')
    // One moment for all of them: the order they were stored in decides.
    sqlite.prepare('UPDATE messages SET created_at = ?').run(NOW)
    const behind = (messageId: string) =>
      isBehindChange(sqlite, { roomId: 'chat', agentId: ID, messageId })
    expect([behind('m1'), behind('m2')]).toEqual([true, false])
    world.db.tx(() => deleteRoom(sqlite, 'chat', 'chat', NOW))
    expect(sqlite.prepare('SELECT * FROM engine_changes').all()).toEqual([])
  })
})

test('a crash before the commit leaves everything as it was; after it, the change is whole', async () => {
  await withChangeWorld(team, async (world) => {
    const { db } = world
    world.room('chat', [ID], 'direct')
    await turn(world, 'chat')
    const all = () =>
      Object.fromEntries(
        (
          db.sqlite
            .prepare(
              "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE '%_fts%'",
            )
            .all() as { name: string }[]
        ).map(({ name }) => [name, db.sqlite.prepare(`SELECT * FROM "${name}"`).all()]),
      )
    const before = all()
    expect(() =>
      db.tx((sqlite) => {
        const folder = { stored: '/tmp', real: '/tmp' }
        changeEngine(sqlite, { agentId: ID, to: 'score', model: MODEL, folder }, NOW)
        throw new Error('the power went')
      }),
    ).toThrow('the power went')
    expect(all()).toEqual(before)
    expect((await turn(world, 'chat')).engine).toBe('codex')
    world.change(ID, 'score')
    expect(db.sqlite.prepare('SELECT * FROM coding_sessions').all()).toEqual([])
    expect(db.sqlite.prepare('SELECT from_engine, to_engine FROM engine_changes').all()).toEqual([
      { from_engine: 'codex', to_engine: 'score' },
    ])
    expect((await turn(world, 'chat')).engine).toBe('score')
  })
})

test('AP-12: a document whose turn never began is told after the change too, once at each try', async () => {
  await withChangeWorld(team, async (world) => {
    world.room('chat', [ID], 'direct')
    // As when the program isn't installed: no turn of it says where it worked.
    await turn(world, 'chat', 'Read')
    const saved = [{ agentId: ID, path: 'attachments/2026-12-30/plan.pdf' }]
    const document = { kind: 'document', mediaId: 'a'.repeat(32), name: 'plan.pdf', contentType: 'application/pdf', size: 9, saved } // prettier-ignore
    world.db.sqlite
      .prepare("UPDATE messages SET parts = ? WHERE author_kind = 'you'")
      .run(JSON.stringify([{ kind: 'text', text: 'Read' }, document]))
    world.change(ID, 'score')
    for (let tries = 0; tries < 2; tries += 1) {
      const last = world.started.at(-1)!
      retryReply(world.db.sqlite, 'chat', `reply:${last.turnId}`, `again-${tries}`, new Date().toISOString()) // prettier-ignore
      await world.dispatcher.dispatch()
      const { input, runId, engine } = world.started.at(-1)!
      expect(engine).toBe('score')
      expect(input.match(/^Attached: .*$/gm)).toEqual([`Attached: /tmp/${saved[0]!.path}`])
      await world.finish(runId)
    }
    expect(world.errors).toEqual([])
  })
})
