import { expect, test } from 'vitest'
import { createUntilGone } from '../../src/runtimes/score/sandbox/until-gone.ts'
import { engineSuite, rows, USAGE } from './engine-helpers.ts'
import { sentenceOf } from '../../src/runtimes/score/sentences.ts'
import { tick } from './gate-helpers.ts'
import { delegate, helpersWorld } from './sub-agents-helpers.ts'
import { step, toolsWorld } from './tools-loop-helpers.ts'

// What was wrong where the parts of RT.R4 met, each once (docs/bugs/v2.md).

engineSuite()

test('Stop in the middle of an answer after helpers: what was read goes into the turn’s own transcript, not a helper’s', async () => {
  const world = helpersWorld(
    [step('', delegate(['one'])), [{ event: { kind: 'text', text: 'Half of' } }, { hang: true }]],
    {},
  )
  const runId = await world.start()
  await world.until(() => world.provider.requests.length === 3)
  await tick(20)
  await world.stop(runId)
  await world.over(runId)
  const [own] = rows(world.db, 'SELECT session_id FROM runs WHERE id = ?', runId)
  expect(rows(world.db, "SELECT session_id FROM score_entries WHERE parts LIKE '%Half of%'")).toEqual([own]) // prettier-ignore
})

test('a summary by hand counts for the spending limit of the turn after it, and one without a price stops it', async () => {
  for (const usage of [USAGE, null]) {
    const world = toolsWorld({
      script: (_, request) =>
        request.system.startsWith('The earlier part')
          ? [
              { event: { kind: 'text', text: 'In short.' } },
              { event: { kind: 'finish', reason: 'stop', calls: [], usage, state: null } },
            ]
          : step('word '.repeat(2000)),
    })
    const { db } = world
    for (const text of ['one', 'two']) await world.over(await world.start('builder', text))
    const [{ id: sessionId }] = rows(db, 'SELECT session_id AS id FROM score_sessions') as [
      { id: string },
    ]
    const made = world.engine.compactSession!({ agentId: 'builder', sessionId, keepRecent: 1 })
    expect((await made).status).toBe('compacted')
    // The two turns cost 0.5 together, and the summary 0.25: only with it is the limit reached.
    db.sqlite
      .prepare("UPDATE jobs SET spend_cap_usd = ? WHERE room_id = 'direct-builder'")
      .run(usage ? 0.7 : 100)
    const before = world.provider.requests.length
    const runId = await world.start('builder', 'three')
    await world.over(runId)
    expect(world.status(runId)).toBe('failed')
    expect(world.provider.requests).toHaveLength(before)
    expect(rows(db, 'SELECT error FROM runs WHERE id = ?', runId)[0]!['error']).toBe(
      sentenceOf(usage ? 'spend_cap' : 'spend_unknown'),
    )
  }
})

test('a sandbox that is just being removed doesn’t keep a helper from its command; one that outlived a try does', async () => {
  const tries: ((gone: boolean) => void)[] = []
  const clock = { now: () => 0, sleep: () => new Promise<void>(() => undefined) }
  const ending = createUntilGone<{ runId: string; id: string }>(clock, new AbortController(), {
    key: ({ id }) => id,
    attempt: () => new Promise((resolve) => tries.push(resolve)),
    gone: () => undefined,
  })
  const box = { runId: 'r', id: 'one' }
  const first = ending.end(box)
  expect([ending.openOf('r'), ending.leftOf('r')]).toEqual([[box], []])
  tries.shift()!(false)
  expect(await first).toBe(false)
  expect(ending.leftOf('r')).toEqual([box])
  const again = ending.end(box)
  tries.shift()!(true)
  expect(await again).toBe(true)
  expect([ending.openOf('r'), ending.leftOf('r')]).toEqual([[], []])
})
