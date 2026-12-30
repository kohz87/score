import { expect, test, vi } from 'vitest'
import { addAgent, calls, coding, db, finished, makeRoom, pidAlive, runs, say, setupCodingRuntime, spawned } from './coding-runtime-helpers.ts' // prettier-ignore
import { handedTurn } from './personal-helpers.ts'

// Which turns of a program get a screen, and what ends it (decision 249), in the real service with the made-up program.

setupCodingRuntime()

function lend() {
  const seen = { began: [] as string[], aliveAtEnd: [] as boolean[] }
  coding.screens = {
    begin({ turnId }) {
      seen.began.push(turnId)
      return {
        tools: [],
        call: () => Promise.resolve({ text: '' }),
        end: () => (seen.aliveAtEnd.push(spawned.some(pidAlive)), Promise.resolve()),
      }
    },
    ...{
      appRuns: () => false,
      unready: () => null,
      noDesktop: () => null,
      needsPostgres: () => null,
      hasRoom: () => Promise.resolve(true),
    },
    ...{ seals: { seal: () => '', open: () => ({}) }, stop: () => Promise.resolve() },
  }
  return seen
}

test('Stop ends the screen at once, not only when the program has gone', async () => {
  const seen = lend()
  await addAgent()
  await makeRoom()
  await say('@coder [fixture:slow]')
  await vi.waitFor(() => expect(spawned.some(pidAlive)).toBe(true), { timeout: 10_000 })
  expect([seen.began.length, seen.aliveAtEnd]).toEqual([1, []])
  await coding.stopRun({ agentId: 'coder', runId: runs()[0]!.id })
  expect(seen.aliveAtEnd[0]).toBe(true)
  await finished()
})

test('a step of a job has no screen; the same turn has one when a person began it', async () => {
  const seen = lend()
  await addAgent()
  await makeRoom()
  const run = (owner?: 'orchestration') =>
    coding.startRun({
      ...{ agentId: 'coder', input: 'Hello', turnId: handedTurn('coder', 'person') },
      ...(owner ? { owner } : {}),
    })
  db.sqlite.exec('UPDATE coding_agents SET desktop = 1')
  const heard = () => calls().map((call) => JSON.stringify(call).includes('/goal'))
  await run('orchestration')
  await finished()
  expect(seen.began).toEqual([])
  await run()
  await finished(2)
  expect(seen.began).toHaveLength(1)
  // Who has it isn't told that it has none (DT-25).
  expect(heard()).toEqual([true, false])
  coding.screens = null
  await run()
  await finished(3)
  expect(heard()).toEqual([true, false, true])
})
