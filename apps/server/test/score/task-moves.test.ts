import { expect, test, vi } from 'vitest'
import type { EnginePort } from '../../src/engines/registry.ts'
import { ownWork } from '../../src/engines/own-work.ts'
import { stopTask } from '../../src/domain/score-tasks/stop.ts'
import { taskWorld, type TaskWorld } from './tasks-at-work-helpers.ts'

// RT.U1-40, case by case: opening a task again, stopping its work from the board, and what the agent is told.

const lines = (w: TaskWorld, id: string) =>
  w.db.sqlite
    .prepare('SELECT text FROM score_task_activity WHERE task_id = ? ORDER BY n')
    .all(id)
    .map((row) => row['text'])

async function finished(w: TaskWorld, change: Parameters<TaskWorld['create']>[0] = {}) {
  const { id } = w.create(change)
  await w.wake()
  const [turn] = w.dispatch()
  w.say(turn!, 'finish', 'Here it is.')
  w.end(turn!)
  await w.wake()
  expect(w.status(id)).toBe('review')
  return id
}

test('done, opened again: it waits, nobody has started it, and its history stands', async () => {
  const w = taskWorld()
  const id = await finished(w)
  w.act(id, 'complete')
  w.act(id, 'reopen')
  await w.wake()
  expect(w.task(id)).toMatchObject({ status: 'todo', wanted: false, tries: 1, completed_at: null })
  expect(lines(w, id).slice(-3)).toEqual(['Here it is.', 'Marked done', 'Reopened'])
  w.act(id, 'complete')
  w.act(id, 'restart')
  await w.wake()
  expect(w.task(id)).toMatchObject({ status: 'running', tries: 2 })
  await w.close()
})

test('U1-40c: what the person wants changed is told to the agent, once', async () => {
  const w = taskWorld()
  const id = await finished(w, { roomId: 'team' })
  const opened = () =>
    String(
      w.db.sqlite
        .prepare("SELECT parts FROM messages WHERE author_kind = 'you' ORDER BY rowid DESC LIMIT 1")
        .get()!['parts'],
    )
  expect(opened()).not.toContain('What should change')
  w.act(id, 'request_changes', 'Say it shorter.')
  await w.wake()
  expect(opened()).toContain('Say it shorter.')
  // The next try after that is asked for without words.
  const [turn] = w.dispatch()
  w.end(turn!, 'failed', 'It broke.')
  await w.wake()
  w.act(id, 'unblock')
  await w.wake()
  expect(opened()).not.toContain('Say it shorter.')
  await w.close()
})

test('words that come with “Run again” reach the agent too, and the board’s own words don’t', async () => {
  const w = taskWorld()
  const id = await finished(w, { roomId: 'team' })
  const opened = () =>
    String(
      w.db.sqlite
        .prepare("SELECT parts FROM messages WHERE author_kind = 'you' ORDER BY rowid DESC LIMIT 1")
        .get()!['parts'],
    )
  w.act(id, 'complete')
  w.act(id, 'restart', 'Only of last month.')
  await w.wake()
  expect(opened()).toContain('Only of last month.')
  const [turn] = w.dispatch()
  w.end(turn!, 'failed', 'It broke.')
  await w.wake()
  w.act(id, 'complete')
  w.act(id, 'restart')
  await w.wake()
  expect(opened()).not.toContain('What should change')
  await w.close()
})

test('Stop in a group chat and in a Direct chat: talk beside the task goes on, the task ends when its run has', async () => {
  for (const roomId of ['team', undefined]) {
    const w = taskWorld()
    const { id } = w.create({ roomId })
    await w.wake()
    const [turn] = w.dispatch()
    const talk = w.talk('builder')
    const { running, drafts } = w.db.tx((sqlite) => stopTask(sqlite, id, w.tick()))
    expect(running).toEqual([{ agentId: 'builder', runId: turn!.runId }])
    // What wakes the runner, also when no turn had begun.
    expect(drafts.some((draft) => draft.type === 'task.upserted' && draft.data.id === id)).toBe(
      true,
    )
    await w.wake()
    expect(w.status(id)).toBe('running')
    w.end(turn!, 'cancelled', 'stopped')
    await w.wake()
    expect(w.task(id)).toMatchObject({ status: 'blocked', note: 'You stopped this.' })
    const other = w.db.sqlite.prepare('SELECT state FROM message_runs WHERE chain_id = ?').get(talk)
    expect(other).toEqual({ state: 'pending' })
    expect(() => w.db.tx((sqlite) => stopTask(sqlite, id, w.tick()))).toThrow(/Nobody is working/)
    await w.close()
  }
})

test('a turn that hadn’t begun is stopped too, and the task ends', async () => {
  const w = taskWorld()
  const { id } = w.create()
  await w.wake()
  expect(w.db.tx((sqlite) => stopTask(sqlite, id, w.tick())).running).toEqual([])
  await w.wake()
  expect(w.task(id)).toMatchObject({ status: 'blocked', note: 'You stopped this.' })
  await w.close()
})

test('a Stop the engine doesn’t take says so and moves nothing; Hermes hears of none of the new moves', async () => {
  const w = taskWorld()
  const { id } = w.create()
  await w.wake()
  w.dispatch()
  const stopRun = vi.fn().mockRejectedValue(new Error('The engine is away'))
  const hermes = vi.fn()
  const own = ownWork({
    ...{ db: w.db, ingest: w.ingest, source: { jobs: async () => [] } },
    guarded: {
      taskAction: hermes,
      engines: { engineOfRun: () => ({ stopRun }) },
    } as unknown as EnginePort,
    ...{ engineOf: () => 'score' as const, wake: () => undefined },
  })
  await expect(own.taskAction({ taskId: id, action: 'stop', from: 'done' })).rejects.toThrow(
    'This task changed in the meantime.',
  )
  expect(stopRun).not.toHaveBeenCalled()
  await expect(own.taskAction({ taskId: id, action: 'stop', from: 'working' })).rejects.toThrow(
    'The engine is away',
  )
  await w.wake()
  expect(w.status(id)).toBe('running')
  for (const action of ['stop', 'reopen', 'restart'] as const)
    await expect(own.taskAction({ taskId: 't_1', action })).rejects.toThrow(/Hermes keeps this/)
  expect(hermes).not.toHaveBeenCalled()
  await w.close()
})
