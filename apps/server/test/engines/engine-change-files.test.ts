import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import { failMessageRun } from '../../src/domain/message-runs-failure.ts'
import { retryReply } from '../../src/domain/message-runs.ts'
import { storeMessage } from '../../src/domain/rooms.ts'
import { folderKey } from '../../src/workspace/agent-workspace.ts'
import { withChangeWorld, type ChangeWorld } from './engine-change-helpers.ts'
import { scoreCan } from './score-can.ts'

// NEW AP-12: a document that an agent had as a coding agent, told once its message is tried again on Score's own engine.

let back: () => void
beforeAll(() => void (back = scoreCan(true)))
afterAll(() => back())
let dir = ''
beforeEach(() => void (dir = realpathSync(mkdtempSync(join(tmpdir(), 'score-files-')))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const ID = 'builder'
const PATH = 'attachments/2026-12-30/plan.pdf'
const UNSAVED = 'Attached (could not be saved to your workspace): plan.pdf'
const now = () => new Date().toISOString()

/** The document of the newest message, as the message keeps it. */
function attach(world: ChangeWorld, kept: object) {
  const document = { kind: 'document', mediaId: 'a'.repeat(32), name: 'plan.pdf', contentType: 'application/pdf', size: 9, ...kept } // prettier-ignore
  world.db.sqlite
    .prepare(
      "UPDATE messages SET parts = ? WHERE rowid = (SELECT max(rowid) FROM messages WHERE author_kind = 'you')",
    )
    .run(JSON.stringify([{ kind: 'text', text: 'Read' }, document]))
}
function folder(world: ChangeWorld, name: string): string {
  const path = join(dir, name)
  mkdirSync(join(path, 'attachments/2026-12-30'), { recursive: true })
  world.db.sqlite.prepare('INSERT INTO workspaces VALUES (?, ?, ?, ?)').run(name, name, path, now())
  return path
}
const roomWorksIn = (world: ChangeWorld, id: string | null) =>
  void world.db.sqlite.prepare("UPDATE rooms SET workspace_id = ? WHERE id = 'chat'").run(id)
/** As when its program isn't installed: the turn is made, and refused before it starts. */
async function refused(world: ChangeWorld) {
  const start = world.port.engines.engineFor
  world.port.engines.engineFor = () => {
    throw new Error('not installed')
  }
  await world.dispatcher.dispatch()
  world.port.engines.engineFor = start
  const { turn_id: turnId } = world.db.sqlite
    .prepare("SELECT turn_id FROM message_runs WHERE state = 'pending'")
    .get() as { turn_id: string }
  world.db.tx((sqlite) => failMessageRun(sqlite, turnId, 'not_installed', now()))
  return turnId
}
async function started(world: ChangeWorld) {
  await world.dispatcher.dispatch()
  const turn = world.started.at(-1)!
  expect(turn.engine).toBe('score')
  await world.finish(turn.runId)
  return turn
}
const again = (world: ChangeWorld, turnId: string, nonce: string, another = false) =>
  world.db.tx((sqlite) => retryReply(sqlite, 'chat', `reply:${turnId}`, nonce, now(), { another }))
const lines = (input: string) => input.match(/^Attached.*$/gm)

const CASES = [true, false].flatMap((spoke) =>
  [null, 'project'].flatMap((home) => [home, 'other'].map((later) => ({ spoke, home, later }))),
)
test.each(CASES)(
  'a refused turn, then the change: the document is named where it lies, at each try (%o)',
  async ({ spoke, home, later }) => {
    await withChangeWorld({ coders: [ID], writers: [] }, async (world) => {
      world.room('chat', [ID])
      const places = new Map(['project', 'other', 'own'].map((name) => [name, folder(world, name)]))
      world.db.sqlite.prepare('UPDATE coding_agents SET workspace = ?').run(places.get('own')!)
      if (spoke) {
        await world.ask('chat', ID, 'Hello')
        await world.dispatcher.dispatch()
        await world.finish(world.started.at(-1)!.runId)
      }
      roomWorksIn(world, home)
      const where = join(places.get(home ?? 'own')!, PATH)
      writeFileSync(where, 'made up')
      // Somebody naming the same path in the chat isn't the message telling of it.
      world.db.tx((sqlite) => {
        const parts = [{ kind: 'text' as const, text: `Is ${PATH} the last one?` }]
        const said = {
          id: 'said',
          roomId: 'chat',
          author: { kind: 'you' as const },
          to: [],
          refs: [],
        }
        storeMessage(sqlite, { ...said, parts, createdAt: now(), streaming: false }, now())
      })
      await world.ask('chat', ID, 'Read')
      const key = home === null ? {} : { folder: folderKey(places.get(home)!) }
      attach(world, { saved: [{ agentId: ID, path: PATH, ...key }] })
      let turnId = await refused(world)
      world.change(ID, 'score')
      roomWorksIn(world, later)
      for (const nonce of ['one', 'two']) {
        again(world, turnId, nonce)
        const turn = await started(world)
        expect(lines(turn.input)).toEqual([`Attached: ${where}`])
        expect(turn.input).toContain(`Is ${PATH} the last one?`)
        turnId = turn.turnId
      }
      // It is gone: said, and not named as if it were there. (A plain retry repeats what the first try was told.)
      rmSync(where)
      again(world, turnId, 'three', true)
      expect(lines((await started(world)).input)).toEqual([UNSAVED])
      expect(world.errors.filter((error) => !/not installed/.test(String(error)))).toEqual([])
    })
  },
)

test.each([
  { said: `Attached: ${PATH}`, kept: { saved: [{ agentId: ID, path: PATH }] } },
  { said: UNSAVED, kept: { missed: [{ agentId: ID, name: 'plan.pdf', why: 'made up' }] } },
])('a message from after the change keeps its own word about the document: $said', async (now_) => {
  await withChangeWorld({ coders: [ID], writers: [] }, async (world) => {
    world.room('chat', [ID])
    folder(world, 'project')
    roomWorksIn(world, 'project')
    world.change(ID, 'score')
    await world.ask('chat', ID, `Read\n\n${now_.said}`)
    attach(world, now_.kept)
    const first = await started(world)
    expect(lines(first.input)).toEqual([now_.said])
    again(world, first.turnId, 'one')
    expect(lines((await started(world)).input)).toEqual([now_.said])
  })
})
