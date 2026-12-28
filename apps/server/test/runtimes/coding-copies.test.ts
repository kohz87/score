import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { assertIdle } from '../../src/code/copies/copy-chat.ts'
import { folderOfRun } from '../../src/code/run-folder.ts'
import { copyKey, heldCopies } from '../../src/domain/copy-holds.ts'
import { folderKey } from '../../src/workspace/agent-workspace.ts'
import { insertRow } from '../db-helpers.ts'
import {
  addAgent,
  calls,
  coding,
  db,
  dir,
  finished,
  makeRoom,
  processRows,
  rebootWith,
  runRow,
  seedCrashedRun,
  launches,
  request,
  runs,
  setupCodingRuntime,
  workspace,
} from './coding-runtime-helpers.ts'

// Turns of a coding agent whose chat has a copy of its project (decision 239), with the real queue, admission and launch.

setupCodingRuntime()
afterEach(() => heldCopies.clear())

const ID = '00000000-0000-4000-8000-000000000001'
const AT = '2026-12-28T00:00:00.000Z'

async function chat() {
  await addAgent()
  const { roomId, id: jobId } = (await request('POST', '/api/agents/coder/chats', {})).json() as {
    roomId: string
    id: string
  }
  const root = join(dir, '_copies', ID)
  mkdirSync(root, { recursive: true })
  const { workspace: chosen } = db.sqlite
    .prepare("SELECT workspace FROM coding_agents WHERE id = 'coder'")
    .get() as { workspace: string }
  const copy = () =>
    insertRow(db.sqlite, 'work_copies', {
      ...{ id: ID, job_id: jobId, agent_id: 'coder', root, source: workspace, chosen },
      ...{ source_ref: 'agent:coder', main: 'main', state: 'ready', branch: 'b', base: 'c' },
      ...{ made_at: AT, used_at: AT },
    })
  const ask = async (text: string) => {
    const said = await request('POST', `/api/rooms/${roomId}/messages`, { text, jobId })
    expect(said.statusCode, said.body).toBe(200)
  }
  return { root, copy, ask, key: copyKey(jobId, 'coder') }
}
const waiting = () =>
  db.sqlite.prepare("SELECT turn_id AS id FROM message_runs WHERE state = 'pending'").all() as {
    id: string
  }[]

test('a turn that comes while its copy is made waits, and then works in it; the run says so for good', async () => {
  const { root, copy, ask, key } = await chat()
  heldCopies.add(key)
  await ask('first')
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect([waiting().length, runs().length, launches]).toEqual([1, 0, 0])
  // It isn't even tried: its input isn't fixed yet, so what is written meanwhile goes into the same turn.
  expect(db.sqlite.prepare('SELECT admission_input AS input FROM message_runs').all()).toEqual([
    { input: null },
  ])
  // Asked past the queue it isn't admitted either, and nothing of it is stored.
  const [turn] = waiting()
  const start = { agentId: 'coder', input: 'first', turnId: turn!.id }
  await expect(coding.startRun(start)).rejects.toMatchObject({ status: 409, code: 'copy_busy' })
  expect([waiting().length, runs().length]).toEqual([1, 0])
  copy()
  heldCopies.clear()
  // Whatever wakes the queue.
  await ask('second')
  await finished(1)
  expect(calls()[0]!.cwd).toBe(root)
  const { id } = runs()[0]!
  expect(folderOfRun(db.sqlite, 'coder', id)).toBe(folderKey(root))
  await vi.waitFor(() => expect(waiting()).toEqual([]))
  await finished(runs().length)
  db.sqlite.exec('DELETE FROM work_copies')
  expect(folderOfRun(db.sqlite, 'coder', id)).toBe(folderKey(root))
})

test.each(['held', 'unclear'])(
  'the last look before the program starts sees a copy that is %s',
  async (what) => {
    const { copy, ask, key } = await chat()
    copy()
    const real = coding as unknown as { executeRun: (...args: unknown[]) => Promise<void> }
    const original = real.executeRun.bind(coding)
    real.executeRun = (...args: unknown[]) => {
      if (what === 'held') heldCopies.add(key)
      else db.sqlite.exec("UPDATE work_copies SET going_branch = 'n', going_base = 'c'")
      return original(...args)
    }
    await ask('first')
    await finished(1)
    expect(launches).toBe(0)
    expect(runs()[0]).toMatchObject({ status: 'failed' })
    expect(runs()[0]!.error).toMatch(what === 'held' ? /being done to this chat’s copy/ : /cut off/)
  },
)

test('a turn for a copy that isn’t in order is refused in the chat, with what to do', async () => {
  const { copy, ask } = await chat()
  copy()
  db.sqlite.exec("UPDATE work_copies SET going_branch = 'n', going_base = 'c'")
  await ask('first')
  await vi.waitFor(() => {
    const said = db.sqlite.prepare("SELECT parts FROM messages WHERE author_kind = 'agent'").all()
    expect(JSON.stringify(said)).toContain('Start the job again, or remove the copy')
  })
  expect(launches).toBe(0)
})

test.each(['proven gone', 'released'])(
  'a program that may still be at work keeps the copy as it is, until it is %s',
  async (how) => {
    let outcome: 'alive' | 'gone' = 'alive'
    await rebootWith({ reapRetryMs: 20, killGroup: () => Promise.resolve(outcome) })
    await addAgent()
    await makeRoom()
    seedCrashedRun('cr_dead', { pid: 4000001, start: '5' })
    await coding.recover()
    const idle = () => assertIdle(db.sqlite, { jobId: 'any', agentId: 'coder' })
    expect(idle).toThrow(/couldn’t make sure/)
    if (how === 'released') {
      db.sqlite.exec('UPDATE coding_processes SET unobservable = 1')
      expect(coding.release('coder', 'the person')).toBe(1)
    } else outcome = 'gone'
    await vi.waitFor(() => expect(processRows()).toEqual([]), { timeout: 5000 })
    // The run goes on saying how it ended.
    expect(runRow('cr_dead').terminal_source).toBe('unconfirmed')
    expect(idle).not.toThrow()
  },
)
