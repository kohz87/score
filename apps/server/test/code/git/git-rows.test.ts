import { expect, test } from 'vitest'
import {
  createGitRows,
  GIT_GRACE_MS,
  stoppableRows,
  type GitRows,
  type StoppableRows,
} from '../../../src/code/git/git-rows.ts'
import { MadeUpClock } from '../../score/docker-made-up.ts'
import { place } from '../helpers.ts'

// U4-9c: when Score stops, Git gets time to finish, then its box is ended, and afterwards no row is written.

const ROW = { folder: 'f'.repeat(64), ref: 'agent:builder', command: 'git commit' }

function rows(stop: (id: string, end: (id: string) => void) => Promise<unknown>) {
  const at = place()
  const clock = new MadeUpClock()
  const stopped: string[] = []
  const errors: unknown[] = []
  const inner: GitRows = createGitRows(at.db, () => clock.now())
  const made: StoppableRows = stoppableRows(inner, {
    clock,
    onError: (error) => void errors.push(error),
    stopCommand(id) {
      stopped.push(id)
      return stop(id, (one) => made.end(one, null))
    },
  })
  const state = (id: string) =>
    at.db.sqlite.prepare('SELECT state FROM code_commands WHERE id = ?').get(id)!['state']
  return { made, clock, stopped, errors, state }
}
const turn = () => new Promise((resolve) => setImmediate(resolve))

test('U4-9c: one that ends in time is stored, none is ended, and nothing new starts', async () => {
  const { made, stopped, state } = rows(async () => 'stopped')
  const id = made.begin(ROW)
  let over = false
  const closing = made.close().then(() => (over = true))
  expect(() => made.begin(ROW)).toThrow('Score is being stopped')
  await turn()
  expect(over).toBe(false)
  made.end(id, 0)
  await closing
  expect([stopped, state(id)]).toEqual([[], 'ended'])
})

test('U4-9c: one that goes on is ended after its time, and stored', async () => {
  const { made, clock, stopped, state } = rows(async (id, end) => end(id))
  const id = made.begin(ROW)
  const closing = made.close()
  await turn()
  expect(stopped).toEqual([])
  await clock.pass(GIT_GRACE_MS)
  await closing
  expect([stopped, state(id)]).toEqual([[id], 'ended'])
})

test('U4-9c: one that can’t be ended keeps nobody waiting, and writes nothing afterwards', async () => {
  const { made, clock, state, errors } = rows(() => Promise.reject(new Error('Docker is gone')))
  const id = made.begin(ROW)
  const closing = made.close()
  await turn()
  await clock.pass(GIT_GRACE_MS)
  await turn()
  await clock.pass(60_000)
  await closing
  expect(errors).toHaveLength(1)
  made.end(id, 0)
  // The next start calls it lost.
  expect(state(id)).toBe('running')
})
